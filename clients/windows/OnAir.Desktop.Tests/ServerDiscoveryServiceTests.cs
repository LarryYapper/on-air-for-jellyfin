using System.Net;
using System.Text.Json;
using OnAir.Desktop.Services;
using Xunit;

namespace OnAir.Desktop.Tests;

public sealed class ServerDiscoveryServiceTests
{
    [Fact]
    public void ParseDiscoveryResponse_ValidJellyfinPayload_ParsesAndNormalizesAddress()
    {
        var json = """{"Address":"http://192.168.1.50:8096/","Id":"server-abc-123","Name":"Home Jellyfin"}""";

        var parsed = ServerDiscoveryService.ParseDiscoveryResponse(json);

        Assert.NotNull(parsed);
        Assert.Equal("server-abc-123", parsed!.Id);
        Assert.Equal("Home Jellyfin", parsed.Name);
        Assert.Equal("http://192.168.1.50:8096", parsed.Address);

        // Verify JSON contract matches desktop-player-ui ({ id, name, address })
        var serialized = JsonSerializer.Serialize(parsed);
        using var doc = JsonDocument.Parse(serialized);
        Assert.Equal("server-abc-123", doc.RootElement.GetProperty("id").GetString());
        Assert.Equal("Home Jellyfin", doc.RootElement.GetProperty("name").GetString());
        Assert.Equal("http://192.168.1.50:8096", doc.RootElement.GetProperty("address").GetString());
    }

    [Fact]
    public void ParseDiscoveryResponse_CaseInsensitiveAndFallbacks_HandlesMissingIdOrName()
    {
        var json = """{"address":"https://media.local:8920///"}""";

        var parsed = ServerDiscoveryService.ParseDiscoveryResponse(json);

        Assert.NotNull(parsed);
        Assert.Equal("https://media.local:8920", parsed!.Address);
        Assert.Equal("https://media.local:8920", parsed.Id);
        Assert.Equal("Jellyfin (media.local)", parsed.Name);
    }

    [Fact]
    public void ParseDiscoveryResponse_WildcardAddress_SubstitutesRemoteLanIp()
    {
        var json = """{"Address":"http://0.0.0.0:8096","Id":"srv-1","Name":"Living Room"}""";
        var senderIp = IPAddress.Parse("192.168.10.42");

        var parsed = ServerDiscoveryService.ParseDiscoveryResponse(json, senderIp);

        Assert.NotNull(parsed);
        Assert.Equal("http://192.168.10.42:8096", parsed!.Address);
        Assert.Equal("srv-1", parsed.Id);
        Assert.Equal("Living Room", parsed.Name);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("not-json")]
    [InlineData("[]")]
    [InlineData("""{"Id":"abc","Name":"No Address"}""")]
    [InlineData("""{"Address":"ftp://192.168.1.50:21","Id":"abc","Name":"Bad Scheme"}""")]
    public void ParseDiscoveryResponse_MalformedOrInvalidPayloads_ReturnNull(string raw)
    {
        Assert.Null(ServerDiscoveryService.ParseDiscoveryResponse(raw));
    }

    [Fact]
    public void DeduplicateServers_DeduplicatesByIdAndByNormalizedAddress_PreservingOrder()
    {
        var input = new[]
        {
            new DiscoveredServerDto("srv-1", "Home Jellyfin", "http://192.168.1.50:8096/"),
            new DiscoveredServerDto("SRV-1", "Home Jellyfin Duplicate Id", "http://192.168.1.51:8096"),
            new DiscoveredServerDto("srv-2", "Home Jellyfin Duplicate Addr", "HTTP://192.168.1.50:8096"),
            new DiscoveredServerDto("srv-3", "Media NAS", "http://192.168.1.80:8096"),
            new DiscoveredServerDto("srv-4", "Invalid", ""),
        };

        var deduped = ServerDiscoveryService.DeduplicateServers(input);

        Assert.Equal(2, deduped.Count);
        Assert.Equal("srv-1", deduped[0].Id);
        Assert.Equal("Home Jellyfin", deduped[0].Name);
        Assert.Equal("http://192.168.1.50:8096", deduped[0].Address);
        Assert.Equal("srv-3", deduped[1].Id);
        Assert.Equal("Media NAS", deduped[1].Name);
        Assert.Equal("http://192.168.1.80:8096", deduped[1].Address);
    }

    [Fact]
    public void ComputeDirectedBroadcast_ComputesAccurateIpv4SubnetBroadcast()
    {
        var bcast24 = ServerDiscoveryService.ComputeDirectedBroadcast(
            IPAddress.Parse("192.168.1.42"),
            IPAddress.Parse("255.255.255.0"));
        Assert.Equal(IPAddress.Parse("192.168.1.255"), bcast24);

        var bcast16 = ServerDiscoveryService.ComputeDirectedBroadcast(
            IPAddress.Parse("10.20.30.40"),
            IPAddress.Parse("255.255.0.0"));
        Assert.Equal(IPAddress.Parse("10.20.255.255"), bcast16);

        Assert.Null(ServerDiscoveryService.ComputeDirectedBroadcast(
            IPAddress.IPv6Loopback,
            IPAddress.Parse("255.255.255.0")));
    }
}
