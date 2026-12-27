using System.Runtime.InteropServices;
using OnAir.Desktop.Services;

namespace OnAir.Desktop;

internal static class Program
{
    public const string AppMutexName = "OnAirDesktopAppMutex";

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern int RegisterApplicationRestart(string? pwzCommandline, int dwFlags);

    [STAThread]
    private static void Main()
    {
        using var appMutex = new Mutex(initiallyOwned: true, name: AppMutexName, out var createdNew);
        if (!createdNew)
        {
            SingleInstanceService.TrySignalExistingInstance();
            return;
        }

        try
        {
            TryRegisterForRestart();

            ApplicationConfiguration.Initialize();
            Application.Run(new MainForm());
        }
        finally
        {
            try
            {
                appMutex.ReleaseMutex();
            }
            catch
            {
                // Ignore if mutex was already released.
            }
        }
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
