using System.Text.Json;
using System.Text.Json.Serialization;
using Monergy.Contracts;
using Monergy.Platform;
using Monergy.Services.CustomerIdentity.Application;

namespace Monergy.Services.CustomerIdentity;

public static class ExistingCustomerLinkEndpoints
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
    };

    public static void MapExistingCustomerLink(this WebApplication app)
    {
        var routes = app.MapGroup("/local/v1/administration/customers/owner-links");
        routes.AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            http.Response.Headers.CacheControl = "no-store";
            if (http.Request.Headers.Origin.Count != 0 &&
                http.Request.Headers.Origin.ToString() != $"{http.Request.Scheme}://{http.Request.Host}")
                return Results.StatusCode(403);
            try { return await next(context); }
            catch (TenantBoundaryException e) { return Results.Json(new { error = e.Code }, statusCode: e.Status); }
            catch (TenantAccessException e) { return Results.Json(new { error = e.Code }, statusCode: e.StatusCode); }
            catch (JsonException) { return Results.Json(new { error = "CUSTOMER_LINK_REQUEST_INVALID" }, statusCode: 400); }
            catch (IOException) { return Results.Json(new { error = "CUSTOMER_LINK_REQUEST_TOO_LARGE" }, statusCode: 413); }
            catch (Exception e) when (e is HttpRequestException or System.Data.Common.DbException or InvalidOperationException or KeyNotFoundException)
            { return Results.Json(new { error = "CUSTOMER_LINK_UNAVAILABLE" }, statusCode: 503); }
            catch (OperationCanceledException) when (!http.RequestAborted.IsCancellationRequested)
            { return Results.Json(new { error = "CUSTOMER_LINK_UNAVAILABLE" }, statusCode: 503); }
        });
        routes.MapPost("", async (
            HttpContext http, TenantAccessClient access,
            IExistingCustomerEligibility eligibility,
            IExistingCustomerLinkRepository repository) =>
        {
            var admin = await access.RequireAdministratorAsync(http);
            if (http.Request.ContentType?.Split(';')[0].Trim() != "application/json")
                throw new TenantBoundaryException("CUSTOMER_LINK_REQUEST_INVALID", 400);
            http.Request.EnableBuffering(4096, 16384);
            using var document = await JsonDocument.ParseAsync(http.Request.Body,
                cancellationToken: http.RequestAborted);
            if (document.RootElement.ValueKind != JsonValueKind.Object ||
                document.RootElement.EnumerateObject()
                    .Select(x => x.Name).Distinct(StringComparer.OrdinalIgnoreCase).Count() !=
                document.RootElement.EnumerateObject().Count())
                throw new TenantBoundaryException("CUSTOMER_LINK_REQUEST_INVALID", 400);
            var input = document.RootElement.Deserialize<ExistingCustomerLinkRequest>(Json)
                ?? throw new TenantBoundaryException("CUSTOMER_LINK_REQUEST_INVALID", 400);
            ExistingCustomerOnboarding.Validate(input);
            var member = await eligibility.RequireAsync(http, admin, input.ActorId, http.RequestAborted);
            if (member.ActorId != input.ActorId || member.PolicyVersion != admin.PolicyVersion)
                throw new TenantBoundaryException("CUSTOMER_MEMBER_INVALID", 503);
            CustomerAdministration.Confirm(admin, await access.RequireAdministratorAsync(http));
            var receipt = await repository.CreateAsync(admin.TenantId, admin.ActorId,
                member, input, http.RequestAborted);
            if (receipt.TenantId != admin.TenantId || receipt.ActorId != input.ActorId ||
                receipt.Email != member.Email || receipt.RecordedBy != admin.ActorId ||
                receipt.PolicyVersion != admin.PolicyVersion ||
                receipt.OperationId != input.OperationId || receipt.DisplayName != input.DisplayName ||
                !TenantAccessClient.Identifier(receipt.CustomerId, 128))
                throw new TenantBoundaryException("CUSTOMER_LINK_RECEIPT_INVALID", 503);
            return Results.Ok(receipt);
        });
    }
}
