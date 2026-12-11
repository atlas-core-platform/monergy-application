using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Monergy.Platform;

namespace Monergy.UatGateway;

public static class GatewayExceptionBoundary
{
    private static readonly Action<ILogger, string, PathString, Exception> UnexpectedFailure =
        LoggerMessage.Define<string, PathString>(LogLevel.Error, new EventId(5000, "UnexpectedGatewayFailure"),
            "Unexpected Gateway failure for {Method} {Path}.");

    public static async Task InvokeAsync(HttpContext http, RequestDelegate next)
    {
        try
        {
            await next(http).ConfigureAwait(false);
        }
        catch (TenantBoundaryException failure)
        {
            if (http.Response.HasStarted) throw;
            http.Response.StatusCode = failure.Status;
            await http.Response.WriteAsJsonAsync(new { error = failure.Code }, http.RequestAborted).ConfigureAwait(false);
        }
        catch (Exception failure) when (failure is HttpRequestException or TaskCanceledException && !http.RequestAborted.IsCancellationRequested)
        {
            if (http.Response.HasStarted) throw;
            http.Response.StatusCode = 503;
            await http.Response.WriteAsJsonAsync(new { error = "OWNER_UNAVAILABLE" }, http.RequestAborted).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (http.RequestAborted.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception failure)
        {
            if (http.Response.HasStarted) throw;
            var loggerFactory = http.RequestServices?.GetService<ILoggerFactory>();
            if (loggerFactory is not null)
                UnexpectedFailure(loggerFactory.CreateLogger("Monergy.UatGateway.ExceptionBoundary"),
                    http.Request.Method, http.Request.Path, failure);
            http.Response.Clear();
            http.Response.StatusCode = 500;
            await http.Response.WriteAsJsonAsync(new { error = "GATEWAY_UNEXPECTED_FAILURE" }, http.RequestAborted).ConfigureAwait(false);
        }
    }
}
