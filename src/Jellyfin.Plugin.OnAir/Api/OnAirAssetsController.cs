using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.OnAir.Api;

/// <summary>
/// Serves the embedded compiled frontend assets (client.js and client.css) to Jellyfin Web.
/// </summary>
[ApiController]
[AllowAnonymous]
[Route("OnAir")]
public sealed class OnAirAssetsController : ControllerBase
{
    private static readonly Assembly PluginAssembly = typeof(Plugin).Assembly;

    [HttpGet("client.js")]
    [Produces("application/javascript")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public IActionResult GetClientScript()
    {
        return ServeEmbeddedResource("Jellyfin.Plugin.OnAir.Web.client.js", "application/javascript; charset=utf-8");
    }

    [HttpGet("client.css")]
    [Produces("text/css")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public IActionResult GetClientStyles()
    {
        return ServeEmbeddedResource("Jellyfin.Plugin.OnAir.Web.client.css", "text/css; charset=utf-8");
    }

    private IActionResult ServeEmbeddedResource(string resourceName, string contentType)
    {
        var stream = PluginAssembly.GetManifestResourceStream(resourceName);
        if (stream is null)
        {
            return NotFound();
        }

        Response.Headers.CacheControl = "public, max-age=3600";
        return File(stream, contentType);
    }
}
