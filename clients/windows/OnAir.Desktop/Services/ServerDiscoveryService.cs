using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace OnAir.Desktop.Services;

public sealed record DiscoveredServerDto(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("address")] string Address);

/// <summary>
/// Discovers Jellyfin servers on the local network using the official Jellyfin
/// UDP broadcast discovery protocol ("who is JellyfinServer?" on UDP port 7359).
/// </summary>
public sealed class ServerDiscoveryService
{
    public const int DiscoveryPort = 7359;
    public const string DiscoveryMessage = "who is JellyfinServer?";
    public const int DefaultTimeoutMs = 1500;

    public async Task<IReadOnlyList<DiscoveredServerDto>> DiscoverLocalServersAsync(
        int timeoutMs = DefaultTimeoutMs,
        CancellationToken cancellationToken = default)
    {
        var effectiveTimeoutMs = Math.Clamp(timeoutMs, 400, 5000);
        var discovered = new List<DiscoveredServerDto>();

        try
        {
            using var udp = new UdpClient(new IPEndPoint(IPAddress.Any, 0))
            {
                EnableBroadcast = true,
            };

            var payload = Encoding.UTF8.GetBytes(DiscoveryMessage);
            var targets = GetBroadcastEndpoints();

            foreach (var endpoint in targets)
            {
                try
                {
                    await udp.SendAsync(payload, payload.Length, endpoint).ConfigureAwait(false);
                }
                catch
                {
                    // Ignore individual interface/broadcast send failures (e.g. disconnected VPN/virtual NICs).
                }
            }

            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeoutCts.CancelAfter(effectiveTimeoutMs);

            while (!timeoutCts.IsCancellationRequested)
            {
                UdpReceiveResult receiveResult;
                try
                {
                    receiveResult = await udp.ReceiveAsync(timeoutCts.Token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch (SocketException)
                {
                    break;
                }
                catch (ObjectDisposedException)
                {
                    break;
                }

                var rawJson = Encoding.UTF8.GetString(receiveResult.Buffer);
                var parsed = ParseDiscoveryResponse(rawJson, receiveResult.RemoteEndPoint?.Address);
                if (parsed is not null)
                {
                    discovered.Add(parsed);
                }
            }
        }
        catch
        {
            // Never crash UI bridge if UDP sockets are blocked by firewall or offline network.
        }

        return DeduplicateServers(discovered);
    }

    public static DiscoveredServerDto? ParseDiscoveryResponse(string? json, IPAddress? remoteAddress = null)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return null;
            }

            var rawAddress = TryGetStringPropertyCaseInsensitive(doc.RootElement, "Address");
            var normalizedAddress = NormalizeDiscoveredAddress(rawAddress, remoteAddress);
            if (string.IsNullOrEmpty(normalizedAddress))
            {
                return null;
            }

            var id = (TryGetStringPropertyCaseInsensitive(doc.RootElement, "Id") ?? string.Empty).Trim();
            var name = (TryGetStringPropertyCaseInsensitive(doc.RootElement, "Name") ?? string.Empty).Trim();

            if (string.IsNullOrEmpty(id))
            {
                id = normalizedAddress;
            }

            if (string.IsNullOrEmpty(name))
            {
                name = Uri.TryCreate(normalizedAddress, UriKind.Absolute, out var uri) && !string.IsNullOrWhiteSpace(uri.Host)
                    ? $"Jellyfin ({uri.Host})"
                    : "Jellyfin Server";
            }

            return new DiscoveredServerDto(id, name, normalizedAddress);
        }
        catch
        {
            return null;
        }
    }

    public static IReadOnlyList<DiscoveredServerDto> DeduplicateServers(IEnumerable<DiscoveredServerDto> servers)
    {
        var seenIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var seenAddresses = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var results = new List<DiscoveredServerDto>();

        foreach (var server in servers)
        {
            if (server is null)
            {
                continue;
            }

            var normalizedAddr = NormalizeDiscoveredAddress(server.Address, remoteAddress: null);
            if (string.IsNullOrEmpty(normalizedAddr))
            {
                continue;
            }

            var id = (server.Id ?? string.Empty).Trim();
            var name = (server.Name ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(id))
            {
                id = normalizedAddr;
            }

            if (seenIds.Contains(id) || seenAddresses.Contains(normalizedAddr))
            {
                continue;
            }

            seenIds.Add(id);
            seenAddresses.Add(normalizedAddr);
            results.Add(new DiscoveredServerDto(id, string.IsNullOrEmpty(name) ? "Jellyfin Server" : name, normalizedAddr));
        }

        return results;
    }

    public static IPAddress? ComputeDirectedBroadcast(IPAddress address, IPAddress subnetMask)
    {
        if (address.AddressFamily != AddressFamily.InterNetwork || subnetMask.AddressFamily != AddressFamily.InterNetwork)
        {
            return null;
        }

        var ipBytes = address.GetAddressBytes();
        var maskBytes = subnetMask.GetAddressBytes();
        if (ipBytes.Length != 4 || maskBytes.Length != 4)
        {
            return null;
        }

        var broadcast = new byte[4];
        for (var i = 0; i < 4; i++)
        {
            broadcast[i] = (byte)(ipBytes[i] | ~maskBytes[i]);
        }

        return new IPAddress(broadcast);
    }

    private static IReadOnlyList<IPEndPoint> GetBroadcastEndpoints()
    {
        var seen = new HashSet<IPAddress>();
        var endpoints = new List<IPEndPoint>();

        // Always send to the standard limited broadcast address first.
        seen.Add(IPAddress.Broadcast);
        endpoints.Add(new IPEndPoint(IPAddress.Broadcast, DiscoveryPort));

        // Also send to each active IPv4 interface's directed subnet broadcast so multi-homed
        // Windows hosts (WSL/Hyper-V/Tailscale/VPN + LAN) still reach local Jellyfin servers.
        try
        {
            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up
                    || nic.NetworkInterfaceType == NetworkInterfaceType.Loopback
                    || !nic.Supports(NetworkInterfaceComponent.IPv4))
                {
                    continue;
                }

                var props = nic.GetIPProperties();
                foreach (var unicast in props.UnicastAddresses)
                {
                    if (unicast.Address.AddressFamily != AddressFamily.InterNetwork
                        || unicast.IPv4Mask is null
                        || IPAddress.IsLoopback(unicast.Address))
                    {
                        continue;
                    }

                    var directed = ComputeDirectedBroadcast(unicast.Address, unicast.IPv4Mask);
                    if (directed is not null && seen.Add(directed))
                    {
                        endpoints.Add(new IPEndPoint(directed, DiscoveryPort));
                    }
                }
            }
        }
        catch
        {
            // Fall back to global 255.255.255.255 broadcast only.
        }

        return endpoints;
    }

    private static string? TryGetStringPropertyCaseInsensitive(JsonElement obj, string propertyName)
    {
        foreach (var prop in obj.EnumerateObject())
        {
            if (string.Equals(prop.Name, propertyName, StringComparison.OrdinalIgnoreCase)
                && prop.Value.ValueKind == JsonValueKind.String)
            {
                return prop.Value.GetString();
            }
        }

        return null;
    }

    private static string NormalizeDiscoveredAddress(string? rawAddress, IPAddress? remoteAddress)
    {
        if (string.IsNullOrWhiteSpace(rawAddress))
        {
            return string.Empty;
        }

        var trimmed = rawAddress.Trim();
        if (!trimmed.Contains("://", StringComparison.Ordinal))
        {
            trimmed = $"http://{trimmed}";
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri))
        {
            return string.Empty;
        }

        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
            && !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return string.Empty;
        }

        // If Jellyfin advertised a wildcard bind address (0.0.0.0 / ::), substitute the responder's LAN IP.
        if (remoteAddress is not null
            && !IPAddress.IsLoopback(remoteAddress)
            && (uri.Host == "0.0.0.0" || uri.Host == "::" || uri.Host == "[::]"))
        {
            var builder = new UriBuilder(uri)
            {
                Host = remoteAddress.ToString(),
            };
            uri = builder.Uri;
        }

        var formatted = uri.GetLeftPart(UriPartial.Path).TrimEnd('/');
        return formatted;
    }
}
