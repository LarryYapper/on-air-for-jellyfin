using System.Text;
using System.Text.Json;

namespace OnAir.Desktop.Services;

public sealed record WindowBoundsState(int X, int Y, int Width, int Height, bool Maximized);

public sealed class AppStateStore
{
    private readonly string _directory;
    private readonly string _statePath;
    private readonly string _windowPath;
    private readonly string _pipWindowPath;

    public AppStateStore(string? customDirectory = null)
    {
        _directory = customDirectory ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "OnAir");
        _statePath = Path.Combine(_directory, "state.json");
        _windowPath = Path.Combine(_directory, "window.json");
        _pipWindowPath = Path.Combine(_directory, "pip-window.json");
    }

    public string? LoadStateJson()
    {
        if (!File.Exists(_statePath))
        {
            return null;
        }

        return File.ReadAllText(_statePath, Encoding.UTF8);
    }

    public void SaveStateJson(string json)
    {
        Directory.CreateDirectory(_directory);
        var tempPath = _statePath + ".tmp";
        File.WriteAllText(tempPath, json, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
        File.Move(tempPath, _statePath, overwrite: true);
    }

    public WindowBoundsState? LoadWindowBounds()
    {
        try
        {
            if (!File.Exists(_windowPath))
            {
                return null;
            }

            var json = File.ReadAllText(_windowPath, Encoding.UTF8);
            return JsonSerializer.Deserialize<WindowBoundsState>(json);
        }
        catch
        {
            return null;
        }
    }

    public void SaveWindowBounds(WindowBoundsState bounds)
    {
        try
        {
            Directory.CreateDirectory(_directory);
            var json = JsonSerializer.Serialize(bounds);
            File.WriteAllText(_windowPath, json, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
        }
        catch
        {
            // Non-fatal UI persistence error.
        }
    }

    public WindowBoundsState? LoadPipBounds()
    {
        try
        {
            if (!File.Exists(_pipWindowPath))
            {
                return null;
            }

            var json = File.ReadAllText(_pipWindowPath, Encoding.UTF8);
            return JsonSerializer.Deserialize<WindowBoundsState>(json);
        }
        catch
        {
            return null;
        }
    }

    public void SavePipBounds(WindowBoundsState bounds)
    {
        try
        {
            Directory.CreateDirectory(_directory);
            var json = JsonSerializer.Serialize(bounds);
            File.WriteAllText(_pipWindowPath, json, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
        }
        catch
        {
            // Non-fatal UI persistence error.
        }
    }
}
