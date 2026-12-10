using Dapper;
using Monergy.Platform;
using Monergy.Services.CustomerIdentity.Application;

namespace Monergy.Services.CustomerIdentity.Infrastructure;

public sealed class PostgresExistingCustomerLink(PostgresTenantSessions sessions)
    : IExistingCustomerLinkRepository
{
    private sealed record StoredReceipt(
        string TenantId, string CustomerId, string ActorId, string Email, string DisplayName,
        string OperationId, string RecordedBy, long PolicyVersion, DateTime RecordedAt)
    {
        public ExistingCustomerLinkReceipt ToContract() => new(
            TenantId, CustomerId, ActorId, Email, DisplayName, OperationId, RecordedBy,
            PolicyVersion, new DateTimeOffset(DateTime.SpecifyKind(RecordedAt, DateTimeKind.Utc)));
    }

    private const string ReceiptSql = """
                SELECT @Tenant AS TenantId,customer_id AS CustomerId,actor_id AS ActorId,
                       normalized_email AS Email,display_name AS DisplayName,
                       replace(operation_id::text,'-','') AS OperationId,
                       administrator_actor_id AS RecordedBy,policy_version AS PolicyVersion,recorded_at AS RecordedAt
                FROM customer_identity.customer_owner_link_receipts
                WHERE operation_id=@Operation;
        """;
    public async Task<ExistingCustomerLinkReceipt> CreateAsync(
        string tenant, string administrator, EligibleCustomerMember member,
        ExistingCustomerLinkRequest request, CancellationToken ct)
    {
        ExistingCustomerOnboarding.Validate(request);
        await using var db = await sessions.OpenAsync(tenant, ct);
        await using var tx = await db.BeginTransactionAsync(ct);
        var operation = Guid.ParseExact(request.OperationId, "N");
        // Two stable locks serialize operation replay and multiple requests
        // for the same existing identity. Both are scoped to its tenant DB.
        await db.ExecuteAsync(new CommandDefinition(
            "SELECT pg_advisory_xact_lock(hashtextextended(@Operation,95));",
            new { Operation = request.OperationId }, tx, cancellationToken: ct));
        await db.ExecuteAsync(new CommandDefinition(
            "SELECT pg_advisory_xact_lock(hashtextextended(@Actor,96));",
            new { Actor = request.ActorId }, tx, cancellationToken: ct));
        var storedPrevious = await db.QuerySingleOrDefaultAsync<StoredReceipt>(
            new CommandDefinition(ReceiptSql,
                new { Tenant = tenant, Operation = operation }, tx, cancellationToken: ct));
        var previous = storedPrevious?.ToContract();
        if (previous is not null)
        {
            if (previous.ActorId != request.ActorId || previous.RecordedBy != administrator ||
                previous.DisplayName != request.DisplayName || previous.Email != member.Email ||
                previous.PolicyVersion != member.PolicyVersion)
                throw new TenantBoundaryException("CUSTOMER_LINK_OPERATION_CONFLICT", 409);
            await tx.CommitAsync(ct);
            return previous;
        }
        // Never claim an actor that is missing, has a different verified
        // identity, is already linked to any Customer or has no activated login.
        var principal = await db.QuerySingleOrDefaultAsync<string>(
            new CommandDefinition("""
                SELECT normalized_email FROM customer_identity.tenant_principals
                WHERE actor_id=@Actor;
                """, new { Actor = request.ActorId }, tx, cancellationToken: ct));
        if (principal is null || principal != member.Email)
            throw new TenantBoundaryException("CUSTOMER_IDENTITY_MISMATCH", 409);
        var activated = await db.ExecuteScalarAsync<bool>(new CommandDefinition("""
            SELECT EXISTS(SELECT 1 FROM customer_identity.persona_credentials
                          WHERE actor_id=@Actor);
            """, new { Actor = request.ActorId }, tx, cancellationToken: ct));
        if (!activated)
            throw new TenantBoundaryException("CUSTOMER_LOGIN_NOT_ACTIVATED", 409);
        var linked = await db.ExecuteScalarAsync<bool>(new CommandDefinition("""
            SELECT EXISTS(SELECT 1 FROM customer_identity.customers
                          WHERE owner_actor_id=@Actor);
            """, new { Actor = request.ActorId }, tx, cancellationToken: ct));
        if (linked)
            throw new TenantBoundaryException("CUSTOMER_ALREADY_LINKED", 409);
        var customerId = "customer-" + Guid.NewGuid().ToString("N");
        var values = new
        {
            CustomerId = customerId,
            request.DisplayName,
            Actor = request.ActorId,
            Operation = operation,
            Administrator = administrator,
            Email = member.Email,
            member.PolicyVersion,
            Event = Guid.NewGuid()
        };
        await db.ExecuteAsync(new CommandDefinition("""
            INSERT INTO customer_identity.customers
                (customer_id,display_name,owner_actor_id,ownership_evidence)
            VALUES (@CustomerId,@DisplayName,@Actor,
                    'Tenant-admin governed existing-identity activation');
            """, values, tx, cancellationToken: ct));
        await db.ExecuteAsync(new CommandDefinition("""
            INSERT INTO customer_identity.customer_profiles
                (customer_id,display_name,version,updated_at)
            VALUES (@CustomerId,@DisplayName,1,clock_timestamp());
            """, values, tx, cancellationToken: ct));
        await db.ExecuteAsync(new CommandDefinition("""
            INSERT INTO customer_identity.customer_owner_link_receipts
                (operation_id,actor_id,customer_id,administrator_actor_id,
                 normalized_email,display_name,policy_version)
            VALUES (@Operation,@Actor,@CustomerId,@Administrator,
                    @Email,@DisplayName,@PolicyVersion);
            """, values, tx, cancellationToken: ct));
        await db.ExecuteAsync(new CommandDefinition("""
            INSERT INTO customer_identity.registration_events
                (event_id,action,actor_id,customer_id)
            VALUES (@Event,'ADMIN_EXISTING_CUSTOMER_LINKED',@Actor,@CustomerId);
            """, values, tx, cancellationToken: ct));
        // Round-trip through PostgreSQL to return its canonical timestamp and
        // make the original response byte-equivalent to an idempotent replay.
        var storedReceipt = await db.QuerySingleAsync<StoredReceipt>(
            new CommandDefinition(ReceiptSql,
                new { Tenant = tenant, Operation = operation }, tx, cancellationToken: ct));
        await tx.CommitAsync(ct);
        return storedReceipt.ToContract();
    }
}
