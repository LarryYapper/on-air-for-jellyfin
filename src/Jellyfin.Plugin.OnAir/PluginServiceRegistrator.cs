using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Services;
using Jellyfin.Plugin.OnAir.Storage;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.OnAir;

/// <summary>
/// Registers On Air services and background web-injection lifecycle with Jellyfin's DI container.
/// </summary>
public sealed class PluginServiceRegistrator : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection serviceCollection, IServerApplicationHost applicationHost)
    {
        serviceCollection.AddSingleton(sp =>
        {
            var appPaths = sp.GetRequiredService<IApplicationPaths>();
            var logger = sp.GetService<ILogger<UserWatchPlanStore>>();
            var dataDir = Path.Combine(appPaths.PluginConfigurationsPath, "OnAir");

            return new UserWatchPlanStore(
                dataDir,
                defaultPreferencesFactory: () =>
                {
                    var cfg = Plugin.Instance?.Configuration;
                    return new UserPreferences
                    {
                        SlotBudgets = new SlotBudgetPreferences
                        {
                            Morning = cfg?.DefaultMorningBudgetMinutes ?? 45,
                            Afternoon = cfg?.DefaultAfternoonBudgetMinutes ?? 60,
                            Evening = cfg?.DefaultEveningBudgetMinutes ?? 90
                        },
                        DailyBudgets = new DailyBudgetPreferences
                        {
                            DefaultMinutes = cfg?.DefaultDailyBudgetMinutes ?? 120
                        }
                    };
                },
                logger: logger);
        });

        serviceCollection.AddSingleton<JellyfinLibraryAdapter>();
        serviceCollection.AddSingleton<TmdbMetadataService>();
        serviceCollection.AddSingleton<OnAirService>();
        serviceCollection.AddSingleton<WebInjectionService>();
        serviceCollection.AddHostedService(sp => sp.GetRequiredService<WebInjectionService>());
        serviceCollection.AddHostedService<WatchProgressMonitorService>();
    }
}
