using System.Runtime.InteropServices;

namespace OnAir.Desktop;

internal static class Program
{
    public const string AppMutexName = "OnAirDesktopAppMutex";

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern int RegisterApplicationRestart(string? pwzCommandline, int dwFlags);

    [STAThread]
    private static void Main()
    {
        using var appMutex = new Mutex(initiallyOwned: false, name: AppMutexName);
        TryRegisterForRestart();

        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm());

        GC.KeepAlive(appMutex);
    }

    private static void TryRegisterForRestart()
    {
        try
        {
            // Allows Windows Restart Manager / Inno Setup (/RESTARTAPPLICATIONS)
            // to relaunch OnAir.exe automatically after an in-app update.
            RegisterApplicationRestart(null, 0);
        }
        catch
        {
            // Safe no-op on restricted environments.
        }
    }
}
