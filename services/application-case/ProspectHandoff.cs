using System.Security.Cryptography;
using Dapper;
using Monergy.Platform;
using Monergy.Services.ApplicationCase.Application;
using Npgsql;

namespace Monergy.Services.ApplicationCase;

public sealed record BindProspectRequest(string OperationId, string ActorId);
public sealed record ProspectBindingView(string ProspectId, string BindingId, string ActorId,
    string DisplayName, string State);

// All bindings and lifecycle events belong to Application Case. Identity
// evidence is read from C&I, never accepted from a browser.
public sealed class PostgresProspectHandoff : IAsyncDisposable
{
    private readonly ProtectedTenantDatabaseConnections connections;
    private readonly bool allowLocalTester;
    public PostgresProspectHandoff(IConfiguration configuration, IHostEnvironment environment)
    {
        PhysicalPersistenceGuard.EnsureAllowed(configuration);
        allowLocalTester = environment.IsDevelopment() && configuration["Monergy:ExecutionZone"] == "LOCAL";
        connections = new(configuration, "application-case", "Monergy:Persistence:ApplicationCase:RuntimeConnections");
    }

    public async Task<IReadOnlyList<ProspectBindingView>> ListAsync(string tenant, string? actor, CancellationToken ct)
    {
        await using var db = await OpenAsync(tenant, ct);
        return (await db.QueryAsync<ProspectBindingView>(new CommandDefinition("""
            SELECT p.prospect_id AS ProspectId, coalesce(b.binding_id,'') AS BindingId,
                   coalesce(b.actor_id,'') AS ActorId,p.display_name AS DisplayName,p.state AS State
            FROM application_case.dsa_prospects p
            LEFT JOIN application_case.dsa_prospect_bindings b
              ON b.tenant_id=p.tenant_id AND b.prospect_id=p.prospect_id
            WHERE p.tenant_id=@Tenant AND (@Actor::text IS NULL OR b.actor_id=@Actor)
            ORDER BY p.created_at DESC,p.prospect_id LIMIT 100;
            """, new { Tenant = tenant, Actor = actor }, cancellationToken: ct))).AsList();
    }

    public async Task<ProspectBindingView> RecordBindingAsync(TenantAdminContext admin, string prospect,
        BindProspectRequest input, Func<Task<TenantAdminContext>> recheck, CancellationToken ct)
    {
        if (!ValidProspect(prospect) || !TenantAccessClient.Identifier(input.ActorId, 128) ||
            !Guid.TryParseExact(input.OperationId, "N", out _) || input.OperationId.Any(c => !char.IsAsciiHexDigitLower(c)))
            throw new ApplicationCaseException("PROSPECT_BINDING_INVALID", 400);
        await using var db = await OpenAsync(admin.TenantId, ct);
        await using var tx = await db.BeginTransactionAsync(ct);
        await db.ExecuteAsync(Cmd("SELECT pg_advisory_xact_lock(hashtextextended(@Tenant,812));",
            new { Tenant = admin.TenantId }, tx, ct));
        var matches = (await db.QueryAsync<BindingRow>(Cmd("""
            SELECT binding_id AS BindingId,prospect_id AS ProspectId,actor_id AS ActorId,
                   administrator_id AS AdministratorId,operation_id AS OperationId
            FROM application_case.dsa_prospect_bindings
            WHERE tenant_id=@Tenant AND (prospect_id=@Prospect OR actor_id=@Actor OR operation_id=@Operation);
            """, new { Tenant = admin.TenantId, Prospect = prospect, Actor = input.ActorId, Operation = input.OperationId }, tx, ct))).AsList();
        if (matches.Count > 1) throw new ApplicationCaseException("PROSPECT_BINDING_CONFLICT", 409);
        var prior = matches.SingleOrDefault();
        var row = await db.QuerySingleOrDefaultAsync<ProspectRow>(Cmd("""
            SELECT display_name AS DisplayName,state AS State,version AS Version
            FROM application_case.dsa_prospects WHERE tenant_id=@Tenant AND prospect_id=@Prospect FOR UPDATE;
            """, new { Tenant = admin.TenantId, Prospect = prospect }, tx, ct))
            ?? throw new ApplicationCaseException("PROSPECT_NOT_FOUND", 404);
        if (prior is not null)
        {
            if (prior.ProspectId != prospect || prior.ActorId != input.ActorId ||
                prior.AdministratorId != admin.ActorId || prior.OperationId != input.OperationId)
                throw new ApplicationCaseException("PROSPECT_BINDING_CONFLICT", 409);
            await tx.CommitAsync(ct);
            return new(prospect, prior.BindingId, prior.ActorId, row.DisplayName, row.State);
        }
        if (row.State != "Draft") throw new ApplicationCaseException("PROSPECT_BINDING_CONFLICT", 409);
        if (await recheck() != admin) throw new ApplicationCaseException("PROSPECT_AUTHORITY_CHANGED", 409);
        var binding = Guid.NewGuid().ToString("N");
        await db.ExecuteAsync(Cmd("""
            INSERT INTO application_case.dsa_prospect_bindings
              (binding_id,tenant_id,prospect_id,actor_id,administrator_id,operation_id)
            VALUES (@Binding,@Tenant,@Prospect,@Actor,@Admin,@Operation);
            """, new
        {
            Binding = binding,
            Tenant = admin.TenantId,
            Prospect = prospect,
            Actor = input.ActorId,
            Admin = admin.ActorId,
            Operation = input.OperationId
        }, tx, ct));
        await tx.CommitAsync(ct);
        return new(prospect, binding, input.ActorId, row.DisplayName, row.State);
    }

    public async Task<ProspectBindingView> ConfirmAsync(CaseActorContext customer, string prospect, string binding,
        Func<Task<ProspectRecipientProof>> verify, Func<Task<CaseActorContext>> recheck, CancellationToken ct)
    {
        if (!ValidProspect(prospect) || binding.Length != 32 || binding.Any(c => !char.IsAsciiHexDigitLower(c)) ||
            customer.CustomerId is null)
            throw new ApplicationCaseException("PROSPECT_BINDING_INVALID", 400);
        var proof = await verify();
        ProspectHandoffPolicy.RequireProof(customer, proof, DateTimeOffset.UtcNow, allowLocalTester);
        await using var db = await OpenAsync(customer.TenantId, ct);
        await using var tx = await db.BeginTransactionAsync(ct);
        await db.ExecuteAsync(Cmd("SELECT pg_advisory_xact_lock(hashtextextended(@Tenant,812));",
            new { Tenant = customer.TenantId }, tx, ct));
        var row = await db.QuerySingleOrDefaultAsync<ProspectRow>(Cmd("""
            SELECT p.display_name AS DisplayName,p.state AS State,p.version AS Version
            FROM application_case.dsa_prospects p
            JOIN application_case.dsa_prospect_bindings b
              ON b.tenant_id=p.tenant_id AND b.prospect_id=p.prospect_id
            WHERE p.tenant_id=@Tenant AND p.prospect_id=@Prospect AND b.binding_id=@Binding AND b.actor_id=@Actor
            FOR UPDATE OF p;
            """, new { Tenant = customer.TenantId, Prospect = prospect, Binding = binding, Actor = customer.ActorId }, tx, ct))
            ?? throw new ApplicationCaseException("PROSPECT_BINDING_NOT_FOUND", 404);
        var previous = await db.QuerySingleOrDefaultAsync<ConfirmationRow>(Cmd("""
            SELECT customer_id AS CustomerId,verification_id AS VerificationId
            FROM application_case.dsa_prospect_confirmations WHERE binding_id=@Binding;
            """, new { Binding = binding }, tx, ct));
        if (previous is not null)
        {
            if (previous.CustomerId != customer.CustomerId || row.State != "Active")
                throw new ApplicationCaseException("PROSPECT_BINDING_CONFLICT", 409);
            await tx.CommitAsync(ct);
            return new(prospect, binding, customer.ActorId, row.DisplayName, row.State);
        }
        if (await recheck() != customer) throw new ApplicationCaseException("PROSPECT_AUTHORITY_CHANGED", 409);
        var state = Enum.Parse<ProspectState>(row.State);
        if (state != ProspectState.Draft) throw new ApplicationCaseException("PROSPECT_BINDING_CONFLICT", 409);
        // The explicit binding is an invitation to confirm, not proof of
        // delivery. Advance only after current authenticated owner confirmation.
        var targets = new[] { ProspectState.Invited, ProspectState.PendingVerification, ProspectState.SetupPending, ProspectState.Active };
        var version = row.Version;
        foreach (var target in targets)
        {
            state = DsaProspectPolicy.Transition(state, target, ProspectTransitionAuthority.CustomerIdentity, true, true);
            version++;
            await db.ExecuteAsync(Cmd("""
                INSERT INTO application_case.dsa_prospect_events(event_id,prospect_id,tenant_id,action,version,occurred_at)
                VALUES (@Event,@Prospect,@Tenant,@Action,@Version,clock_timestamp());
                """, new
            {
                Event = Guid.NewGuid().ToString("N"),
                Prospect = prospect,
                Tenant = customer.TenantId,
                Action = state.ToString(),
                Version = version
            }, tx, ct));
        }
        await db.ExecuteAsync(Cmd("""
            INSERT INTO application_case.dsa_prospect_confirmations
              (binding_id,tenant_id,prospect_id,actor_id,customer_id,verification_id,verified_at,verification_kind)
            VALUES (@Binding,@Tenant,@Prospect,@Actor,@Customer,@Verification,@VerifiedAt,@VerificationKind);
            UPDATE application_case.dsa_prospects SET state='Active',version=@Version,updated_at=clock_timestamp()
            WHERE tenant_id=@Tenant AND prospect_id=@Prospect;
            """, new
        {
            Binding = binding,
            Tenant = customer.TenantId,
            Prospect = prospect,
            Actor = customer.ActorId,
            Customer = customer.CustomerId,
            Verification = proof.VerificationId,
            proof.VerifiedAt,
            proof.VerificationKind,
            Version = version
        }, tx, ct));
        await tx.CommitAsync(ct);
        return new(prospect, binding, customer.ActorId, row.DisplayName, "Active");
    }

    private async Task<NpgsqlConnection> OpenAsync(string tenant, CancellationToken ct)
    {
        var db = await connections.OpenAsync(tenant, ct).ConfigureAwait(false);
        try
        {
            var valid = await db.ExecuteScalarAsync<bool>(new CommandDefinition("""
                SELECT EXISTS(SELECT 1 FROM application_case.tenant_identity
                    WHERE singleton AND tenant_id=@Tenant AND schema_version=9)
                  AND has_table_privilege(current_user,'application_case.dsa_prospect_bindings','SELECT')
                  AND has_table_privilege(current_user,'application_case.dsa_prospect_bindings','INSERT')
                  AND NOT has_table_privilege(current_user,'application_case.dsa_prospect_bindings','UPDATE,DELETE,TRUNCATE')
                  AND has_table_privilege(current_user,'application_case.dsa_prospect_confirmations','SELECT')
                  AND has_table_privilege(current_user,'application_case.dsa_prospect_confirmations','INSERT')
                  AND NOT has_table_privilege(current_user,'application_case.dsa_prospect_confirmations','UPDATE,DELETE,TRUNCATE');
                """, new { Tenant = tenant }, cancellationToken: ct)).ConfigureAwait(false);
            if (!valid) throw new ApplicationCaseException("PROSPECT_STORAGE_INVALID", 503);
            return db;
        }
        catch
        {
            await db.DisposeAsync().ConfigureAwait(false);
            throw;
        }
    }

    private static bool ValidProspect(string value) => value is { Length: 33 } &&
        value.StartsWith("prospect-", StringComparison.Ordinal) && value[9..].All(char.IsAsciiHexDigitLower);
    private static CommandDefinition Cmd(string sql, object args, NpgsqlTransaction tx, CancellationToken ct) =>
        new(sql, args, tx, cancellationToken: ct);
    private sealed record BindingRow(string BindingId, string ProspectId, string ActorId, string AdministratorId, string OperationId);
    private sealed record ProspectRow(string DisplayName, string State, int Version);
    private sealed record ConfirmationRow(string CustomerId, Guid VerificationId);
    public ValueTask DisposeAsync() => connections.DisposeAsync();
}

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
