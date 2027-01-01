using System.Security.Cryptography;
using Dapper;
using Monergy.Platform;
using Monergy.Services.ApplicationCase.Application;
using Npgsql;

namespace Monergy.Services.ApplicationCase.Infrastructure;

public sealed class PostgresDsaProspectApplication : IDsaProspectApplication, IAsyncDisposable
{
    private const string Durability = "Durable test data";
    private readonly TimeProvider clock;
    private readonly ProtectedTenantDatabaseConnections connections;

    public PostgresDsaProspectApplication(IConfiguration configuration, TimeProvider clock)
    {
        PhysicalPersistenceGuard.EnsureAllowed(configuration);
        this.clock = clock;
        connections = new(configuration, "application-case", "Monergy:Persistence:ApplicationCase:RuntimeConnections");
    }

    public async Task<DsaProspectView> CreateAsync(CaseActorContext before, DsaProspectSubmission request,
        Func<CancellationToken, Task<CaseActorContext>> confirm, CancellationToken ct)
    {
        var value = DsaProspectPolicy.Validate(before, request);
        await using var connection = await OpenAsync(before.TenantId, ct).ConfigureAwait(false);
        await using var tx = await connection.BeginTransactionAsync(ct).ConfigureAwait(false);
        await connection.ExecuteAsync(Command("SELECT pg_advisory_xact_lock(hashtextextended(@Key,0));",
            new { Key = before.TenantId + ":" + before.ActorId + ":" + value.OperationId }, tx, ct)).ConfigureAwait(false);
        var replay = await connection.QuerySingleOrDefaultAsync<OperationRow>(Command("""
            SELECT prospect_id AS ProspectId,fingerprint AS Fingerprint
            FROM application_case.dsa_prospect_operations
            WHERE tenant_id=@Tenant AND actor_id=@Actor AND operation_id=@Operation;
            """, new { Tenant = before.TenantId, Actor = before.ActorId, Operation = value.OperationId }, tx, ct)).ConfigureAwait(false);
        var fingerprint = Fingerprint(value);
        if (replay is not null)
        {
            if (replay.Fingerprint != fingerprint) throw new ApplicationCaseException("PROSPECT_OPERATION_REUSE_CONFLICT", 409);
            var replayed = await ReadAsync(connection, tx, before.TenantId, before.ActorId, replay.ProspectId, ct).ConfigureAwait(false);
            await tx.CommitAsync(ct).ConfigureAwait(false);
            return View(replayed, before.ActorId);
        }
        // A distinct operation for the same normalized email must observe the
        // first committed result and return the domain conflict, not race the
        // unique index into an infrastructure error.
        await connection.ExecuteAsync(Command("SELECT pg_advisory_xact_lock(hashtextextended(@Key,1));",
            new { Key = before.TenantId + ":" + value.ContactEmail }, tx, ct)).ConfigureAwait(false);
        var duplicate = await connection.ExecuteScalarAsync<long>(Command("""
            SELECT count(*) FROM application_case.dsa_prospects
            WHERE tenant_id=@Tenant AND contact_email=@Email AND state NOT IN ('Cancelled','Expired');
            """, new { Tenant = before.TenantId, Email = value.ContactEmail }, tx, ct)).ConfigureAwait(false);
        if (duplicate != 0) throw new ApplicationCaseException("PROSPECT_EMAIL_ALREADY_RECORDED", 409);
        var current = await confirm(ct).ConfigureAwait(false);
        if (current != before) throw new ApplicationCaseException("PROSPECT_AUTHORITY_CHANGED", 409);
        var now = clock.GetUtcNow();
        var row = new ProspectRow("prospect-" + Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(12)),
            before.TenantId, before.ActorId, value.DisplayName, value.ContactEmail, "Draft", 1,
            now.UtcDateTime, now.UtcDateTime);
        await connection.ExecuteAsync(Command("""
            INSERT INTO application_case.dsa_prospects(prospect_id,tenant_id,originating_dsa_actor_id,
                display_name,contact_email,state,version,created_at,updated_at)
            VALUES(@ProspectId,@TenantId,@OriginatingDsaActorId,@DisplayName,@ContactEmail,@State,@Version,@CreatedAt,@UpdatedAt);
            """, row, tx, ct)).ConfigureAwait(false);
        await connection.ExecuteAsync(Command("""
            INSERT INTO application_case.dsa_prospect_operations(tenant_id,actor_id,operation_id,prospect_id,fingerprint)
            VALUES(@Tenant,@Actor,@Operation,@Prospect,@Fingerprint);
            """, new
        {
            Tenant = before.TenantId,
            Actor = before.ActorId,
            Operation = value.OperationId,
            Prospect = row.ProspectId,
            Fingerprint = fingerprint
        }, tx, ct)).ConfigureAwait(false);
        await connection.ExecuteAsync(Command("""
            INSERT INTO application_case.dsa_prospect_events(event_id,prospect_id,tenant_id,action,version,occurred_at)
            VALUES(@Event,@Prospect,@Tenant,'Draft',1,@Occurred);
            """, new
        {
            Event = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16)),
            Prospect = row.ProspectId,
            Tenant = before.TenantId,
            Occurred = now.UtcDateTime
        }, tx, ct)).ConfigureAwait(false);
        // PostgreSQL canonicalizes timestamp precision. Return the persisted
        // representation so the first acknowledgement and every idempotent
        // replay have the same receipt.
        var stored = await ReadAsync(connection, tx, before.TenantId, before.ActorId,
            row.ProspectId, ct).ConfigureAwait(false);
        await tx.CommitAsync(ct).ConfigureAwait(false);
        return View(stored, before.ActorId);
    }

    public async Task<IReadOnlyList<DsaProspectView>> ListAsync(CaseActorContext context, CancellationToken ct)
    {
        DsaProspectPolicy.RequireDsa(context);
        await using var connection = await OpenAsync(context.TenantId, ct).ConfigureAwait(false);
        var rows = await connection.QueryAsync<ProspectRow>(Command("""
            SELECT prospect_id AS ProspectId,tenant_id AS TenantId,originating_dsa_actor_id AS OriginatingDsaActorId,
                display_name AS DisplayName,contact_email AS ContactEmail,state AS State,version AS Version,
                created_at AS CreatedAt,updated_at AS UpdatedAt,
                EXISTS(SELECT 1 FROM application_case.dsa_prospect_bindings b
                    WHERE b.tenant_id=application_case.dsa_prospects.tenant_id
                      AND b.prospect_id=application_case.dsa_prospects.prospect_id) AS BindingPending
            FROM application_case.dsa_prospects
            WHERE tenant_id=@Tenant AND originating_dsa_actor_id=@Actor
            ORDER BY created_at DESC LIMIT 100;
            """, new { Tenant = context.TenantId, Actor = context.ActorId }, null, ct)).ConfigureAwait(false);
        return rows.Select(row => View(row, context.ActorId)).ToArray();
    }

    private async Task<NpgsqlConnection> OpenAsync(string tenant, CancellationToken ct)
    {
        try
        {
            var connection = await connections.OpenAsync(tenant, ct).ConfigureAwait(false);
            var valid = await connection.ExecuteScalarAsync<bool>(new CommandDefinition("""
                SELECT EXISTS(SELECT 1 FROM application_case.tenant_identity
                    WHERE singleton AND tenant_id=@Tenant AND schema_version=9)
                  AND has_table_privilege(current_user,'application_case.dsa_prospects','SELECT,INSERT')
                  AND has_table_privilege(current_user,'application_case.dsa_prospect_operations','SELECT,INSERT')
                  AND has_table_privilege(current_user,'application_case.dsa_prospect_events','SELECT,INSERT')
                  AND NOT has_table_privilege(current_user,'application_case.dsa_prospects','DELETE,TRUNCATE')
                  AND NOT has_column_privilege(current_user,'application_case.dsa_prospects','originating_dsa_actor_id','UPDATE');
                """, new { Tenant = tenant }, cancellationToken: ct)).ConfigureAwait(false);
            if (!valid) { await connection.DisposeAsync().ConfigureAwait(false); throw new ApplicationCaseException("PROSPECT_STORAGE_INVALID", 503); }
            return connection;
        }
        catch (Exception failure) when (failure is NpgsqlException or TenantBoundaryException)
        { throw new ApplicationCaseException("PROSPECT_TENANT_UNAVAILABLE", 503); }
    }

    private static async Task<ProspectRow> ReadAsync(NpgsqlConnection connection, NpgsqlTransaction tx,
        string tenant, string actor, string prospect, CancellationToken ct) =>
        await connection.QuerySingleOrDefaultAsync<ProspectRow>(Command("""
            SELECT prospect_id AS ProspectId,tenant_id AS TenantId,originating_dsa_actor_id AS OriginatingDsaActorId,
                display_name AS DisplayName,contact_email AS ContactEmail,state AS State,version AS Version,
                created_at AS CreatedAt,updated_at AS UpdatedAt,
                EXISTS(SELECT 1 FROM application_case.dsa_prospect_bindings b
                    WHERE b.tenant_id=application_case.dsa_prospects.tenant_id
                      AND b.prospect_id=application_case.dsa_prospects.prospect_id) AS BindingPending
            FROM application_case.dsa_prospects
            WHERE tenant_id=@Tenant AND originating_dsa_actor_id=@Actor AND prospect_id=@Prospect;
            """, new { Tenant = tenant, Actor = actor, Prospect = prospect }, tx, ct)).ConfigureAwait(false)
            ?? throw new ApplicationCaseException("PROSPECT_NOT_FOUND", 404);
    private static string Fingerprint(ValidatedDsaProspect value) => Convert.ToHexStringLower(
        SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(value.DisplayName + "\n" + value.ContactEmail)));
    private static DsaProspectView View(ProspectRow row, string actor) => new(row.ProspectId, row.DisplayName,
        row.ContactEmail, row.State, row.Version, new(row.CreatedAt, TimeSpan.Zero), new(row.UpdatedAt, TimeSpan.Zero),
        row.OriginatingDsaActorId == actor, Durability, row.BindingPending);
    private static CommandDefinition Command(string sql, object? parameters, NpgsqlTransaction? tx, CancellationToken ct) =>
        new(sql, parameters, tx, cancellationToken: ct);
    public ValueTask DisposeAsync() => connections.DisposeAsync();
    private sealed record ProspectRow(string ProspectId, string TenantId, string OriginatingDsaActorId,
        string DisplayName, string ContactEmail, string State, int Version, DateTime CreatedAt, DateTime UpdatedAt, bool BindingPending = false);
    private sealed record OperationRow(string ProspectId, string Fingerprint);
}
