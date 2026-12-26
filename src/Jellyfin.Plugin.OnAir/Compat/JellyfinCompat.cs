#if JELLYFIN_10_10
global using JellyfinUser = Jellyfin.Data.Entities.User;
global using JellyfinSortOrder = Jellyfin.Data.Enums.SortOrder;
#else
global using JellyfinUser = Jellyfin.Database.Implementations.Entities.User;
global using JellyfinSortOrder = Jellyfin.Database.Implementations.Enums.SortOrder;
#endif
