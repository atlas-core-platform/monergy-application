using Dapper;
using Monergy.Contracts;
using Monergy.Platform;
using Monergy.Services.CustomerIdentity.Application;
using Monergy.Services.CustomerIdentity.Infrastructure;

namespace Monergy.Services.CustomerIdentity;

public sealed record ProspectRecipientEvidence(string TenantId, string ActorId, string CustomerId,
    Guid VerificationId, DateTimeOffset VerifiedAt, string VerificationKind);

// This owner port distinguishes verified email from explicitly enabled LOCAL
// tester activation. The latter is simulated evidence, never mailbox proof.
public static class ProspectRecipientEndpoints
{
    private sealed record RecipientRow(string TenantId, string ActorId, string CustomerId,
        Guid VerificationId, DateTime VerifiedAt, string VerificationKind);
    public static void MapProspectRecipientEvidence(this WebApplication app)
    {
        if (app.Configuration["Monergy:AccessIntegration:CustomerRelationships"] != "true") return;
        var token = TenantAccessIntegration.Required(app.Configuration, "Monergy:AccessIntegration:CustomerContextToken");
        TenantAccessIntegration.ValidateToken(token);
        app.MapPost("/internal/v1/prospect-eligible/{actor}", async (
            string actor, HttpContext http, TenantAccessClient access, IExistingCustomerEligibility eligibility) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            if (!TenantAccessIntegration.TokenMatches(http.Request.Headers["X-Monergy-Owner-Token"].ToString(), token))
                return (IResult)Results.StatusCode(403);
            try
            {
                var admin = await access.RequireAdministratorAsync(http);
                var member = await eligibility.RequireAsync(http, admin, actor, http.RequestAborted);
                return Results.Ok(new { tenantId = admin.TenantId, actorId = member.ActorId });
            }
            catch (TenantBoundaryException e) { return Results.Json(new { error = e.Code }, statusCode: e.Status); }
            catch (TenantAccessException e) { return Results.Json(new { error = e.Code }, statusCode: e.StatusCode); }
        });
        app.MapGet("/internal/v1/prospect-recipient/{actor}/{customer}", async (
            string actor, string customer, HttpContext http, PostgresTenantSessions sessions) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            if (!TenantAccessIntegration.TokenMatches(http.Request.Headers["X-Monergy-Owner-Token"].ToString(), token))
                return (IResult)Results.StatusCode(403);
            var tenant = http.Request.Headers["X-Monergy-Tenant"].ToString();
            if (!TenantAccessClient.Identifier(tenant, 64) || !TenantAccessClient.Identifier(actor, 128) ||
                !TenantAccessClient.Identifier(customer, 128)) return Results.BadRequest();
            try
            {
                var localTester = app.Environment.IsDevelopment() &&
                    app.Configuration["Monergy:ExecutionZone"] == "LOCAL" &&
                    app.Configuration["Monergy:PersonaCredentials:TesterActivation:Enabled"] == "true";
                await using var db = await sessions.OpenAsync(tenant, http.RequestAborted);
                var evidence = await db.QueryFirstOrDefaultAsync<RecipientRow>(new CommandDefinition("""
                    WITH evidence AS (
                        SELECT event_id,actor_id,customer_id,recorded_at,'EMAIL' AS kind
                        FROM customer_identity.email_access_events WHERE outcome='CODE_VERIFIED'
                        UNION ALL
                        SELECT event_id,actor_id,NULL::text,occurred_at,'LOCAL_TESTER'
                        FROM customer_identity.registration_events
                        WHERE @LocalTester AND action='LOCAL_TESTER_PERSONA_ACTIVATED'
                    )
                    SELECT @Tenant AS TenantId, e.actor_id AS ActorId, c.customer_id AS CustomerId,
                           e.event_id AS VerificationId, e.recorded_at AS VerifiedAt, e.kind AS VerificationKind
                    FROM evidence e
                    JOIN customer_identity.current_customers c
                      ON (e.customer_id IS NULL OR c.customer_id=e.customer_id)
                      AND c.owner_actor_id=e.actor_id AND c.active
                    JOIN customer_identity.tenant_principals p ON p.actor_id=e.actor_id
                    WHERE e.actor_id=@Actor AND c.customer_id=@Customer
                      AND e.recorded_at<=clock_timestamp()
                      AND (SELECT count(*) FROM customer_identity.current_customers x
                           WHERE x.owner_actor_id=@Actor AND x.active)=1
                    ORDER BY e.recorded_at DESC, e.event_id LIMIT 1;
                    """, new { Tenant = tenant, Actor = actor, Customer = customer, LocalTester = localTester }, cancellationToken: http.RequestAborted));
                return evidence is null ? Results.NotFound() : Results.Ok(new ProspectRecipientEvidence(
                    evidence.TenantId, evidence.ActorId, evidence.CustomerId, evidence.VerificationId,
                    new DateTimeOffset(DateTime.SpecifyKind(evidence.VerifiedAt, DateTimeKind.Utc)), evidence.VerificationKind));
            }
            catch (Exception e) when (e is System.Data.Common.DbException or TenantAccessException or TenantBoundaryException)
            { return Results.StatusCode(503); }
        });
    }
}
