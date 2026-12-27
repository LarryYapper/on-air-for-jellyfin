using System.IO.Pipes;
using System.Text;

namespace OnAir.Desktop.Services;

/// <summary>
/// Coordinates single-instance activation on Windows using a per-user named pipe.
/// Secondary launches signal the already-running instance to restore and focus its window.
/// </summary>
public sealed class SingleInstanceService : IDisposable
{
    public const string DefaultPipeName = "OnAirDesktopActivate";
    public const string ActivateCommand = "ACTIVATE";
    public const int DefaultClientTimeoutMs = 800;

    private readonly string _pipeName;
    private readonly CancellationTokenSource _cts = new();
    private int _started;

    public event Action? ActivationRequested;

    public SingleInstanceService(string pipeName = DefaultPipeName)
    {
        _pipeName = string.IsNullOrWhiteSpace(pipeName) ? DefaultPipeName : pipeName;
    }

    public static bool TrySignalExistingInstance(
        string pipeName = DefaultPipeName,
        int timeoutMs = DefaultClientTimeoutMs)
    {
        try
        {
            using var client = new NamedPipeClientStream(".", pipeName, PipeDirection.Out, PipeOptions.None);
            client.Connect(Math.Clamp(timeoutMs, 50, 5000));
            using var writer = new StreamWriter(client, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false), leaveOpen: true)
            {
                AutoFlush = true,
            };
            writer.WriteLine(ActivateCommand);
            writer.Flush();
            try
            {
                client.WaitForPipeDrain();
            }
            catch
            {
                // Ignore if server closed immediately after reading the line.
            }

            return true;
        }
        catch
        {
            return false;
        }
    }

    public void StartListening()
    {
        if (Interlocked.Exchange(ref _started, 1) != 0)
        {
            return;
        }

        _ = Task.Run(() => ListenLoopAsync(_cts.Token));
    }

    private async Task ListenLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await using var server = new NamedPipeServerStream(
                    _pipeName,
                    PipeDirection.In,
                    maxNumberOfServerInstances: 1,
                    PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous);

                await server.WaitForConnectionAsync(ct).ConfigureAwait(false);

                using var readCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                readCts.CancelAfter(500);

                using var reader = new StreamReader(server, Encoding.UTF8, detectEncodingFromByteOrderMarks: false, leaveOpen: true);
                var line = await reader.ReadLineAsync(readCts.Token).ConfigureAwait(false);
                if (string.Equals(line?.Trim(), ActivateCommand, StringComparison.OrdinalIgnoreCase))
                {
                    try
                    {
                        ActivationRequested?.Invoke();
                    }
                    catch
                    {
                        // Isolate subscriber errors so listener continues accepting future launches.
                    }
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }
            catch
            {
                // Brief backoff before recreating the pipe server on transient I/O errors.
                try
                {
                    await Task.Delay(100, ct).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        _cts.Dispose();
    }
}
