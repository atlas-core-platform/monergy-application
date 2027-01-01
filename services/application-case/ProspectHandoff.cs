using Monergy.Platform;
using Monergy.Services.ApplicationCase.Application;

namespace Monergy.Services.ApplicationCase;

public sealed record BindProspectRequest(string OperationId, string ActorId);
public sealed record ProspectBindingView(string ProspectId, string BindingId, string ActorId,
    string DisplayName, string State);

public sealed record ProspectRecipientProof(string TenantId, string ActorId, string CustomerId,
    Guid VerificationId, DateTimeOffset VerifiedAt, string VerificationKind);

public static class ProspectHandoffPolicy
{
    public static void RequireProof(CaseActorContext customer, ProspectRecipientProof proof, DateTimeOffset now, bool allowLocalTester = false)
    {
        if (string.IsNullOrWhiteSpace(customer.CustomerId) || proof.TenantId != customer.TenantId ||
            proof.ActorId != customer.ActorId || proof.CustomerId != customer.CustomerId ||
            proof.VerificationId == Guid.Empty || proof.VerifiedAt == default || proof.VerifiedAt > now.AddSeconds(5) ||
            (proof.VerificationKind != "EMAIL" && !(allowLocalTester && proof.VerificationKind == "LOCAL_TESTER")))
            throw new ApplicationCaseException("PROSPECT_RECIPIENT_UNVERIFIED", 403);
    }
}

public static class ProspectHandoffEndpoints
{
    public static void MapProspectHandoff(this WebApplication app)
    {
        var routes = app.MapGroup("/local/v1/cases/prospect-handoff");
        routes.MapGet("/administration", async (HttpContext http, TenantAccessClient access, PostgresProspectHandoff store) =>
        {
            var admin = await access.RequireAdministratorAsync(http);
            return Results.Ok(await store.ListAsync(admin.TenantId, null, http.RequestAborted));
        });
        routes.MapPost("/administration/{prospect}", async (string prospect, BindProspectRequest request,
            HttpContext http, TenantAccessClient access, CustomerOwnerClient identity, PostgresProspectHandoff store) =>
        {
            var admin = await access.RequireAdministratorAsync(http);
            await identity.RequireProspectEligibleAsync(http, request.ActorId);
            return Results.Ok(await store.RecordBindingAsync(admin, prospect, request,
                () => access.RequireAdministratorAsync(http), http.RequestAborted));
        });
        routes.MapGet("/mine", async (HttpContext http, ApplicationCaseAuthority authority, PostgresProspectHandoff store) =>
        {
            var customer = await authority.RequireCustomerAsync(http);
            return Results.Ok(await store.ListAsync(customer.TenantId, customer.ActorId, http.RequestAborted));
        });
        routes.MapPost("/{prospect}/{binding}/confirm", async (string prospect, string binding, HttpContext http,
            ApplicationCaseAuthority authority, CustomerOwnerClient identity, PostgresProspectHandoff store) =>
        {
            var customer = await authority.RequireCustomerAsync(http);
            return Results.Ok(await store.ConfirmAsync(customer, prospect, binding, async () =>
            {
                try
                {
                    var proof = await identity.ProspectRecipientAsync(customer.TenantId, customer.ActorId, customer.CustomerId!, http.RequestAborted);
                    return new(proof.TenantId, proof.ActorId, proof.CustomerId, proof.VerificationId, proof.VerifiedAt, proof.VerificationKind);
                }
                catch (TenantBoundaryException e) when (e.Status == 404)
                { throw new ApplicationCaseException("PROSPECT_RECIPIENT_UNVERIFIED", 409); }
            }, () => authority.RequireCustomerAsync(http), http.RequestAborted));
        });
    }
}
