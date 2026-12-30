using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Hosting.Internal;
using Monergy.Platform;
using Monergy.Services.ApplicationCase;
using Monergy.Services.ApplicationCase.Application;
using Npgsql;
using Xunit;

namespace Monergy.ApplicationCase.Tests;

[Trait("Category", "Physical")]
public sealed class PostgresProspectHandoffTests
{
    private static string Migration(string name)
    {
        using var stream = typeof(PostgresProspectHandoffTests).Assembly.GetManifestResourceStream(name)
            ?? throw new InvalidOperationException("Migration resource missing.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    private static async Task Execute(NpgsqlConnection db, string sql)
    {
        await using var cmd = new NpgsqlCommand(sql, db);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<object?> Scalar(NpgsqlConnection db, string sql)
    {
        await using var cmd = new NpgsqlCommand(sql, db);
        return await cmd.ExecuteScalarAsync();
    }

    [Fact]
    public async Task BindingAndConfirmationAreScopedSerializedAndImmutable()
    {
        var connection = Environment.GetEnvironmentVariable("MONERGY_PROSPECT_MIGRATION_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Dedicated migration test database is required.");
        var options = new NpgsqlConnectionStringBuilder(connection);
        if (options.Database != "monergy_prospect_migration_test")
            throw new InvalidOperationException("Refusing a non-test database.");
        await using var owner = new NpgsqlConnection(connection);
        await owner.OpenAsync();
        Assert.Equal(false, await Scalar(owner, "SELECT to_regnamespace('application_case') IS NOT NULL"));
        var role = "handoff_runtime_" + Guid.NewGuid().ToString("N");
        var password = Guid.NewGuid().ToString("N");
        await Execute(owner, $"""
            CREATE SCHEMA application_case;
            CREATE TABLE application_case.tenant_identity (
              singleton boolean PRIMARY KEY, tenant_id text UNIQUE NOT NULL,
              schema_version integer NOT NULL CONSTRAINT tenant_identity_schema_version_check CHECK(schema_version=6));
            INSERT INTO application_case.tenant_identity VALUES (true,'T001',6);
            """);
        try
        {
            foreach (var name in new[] { "ProspectSchema7.sql", "ProspectSchema8.sql", "ProspectVerificationMigration.sql" })
                await Execute(owner, Migration(name));
            await Execute(owner, $"""
                CREATE ROLE {role} LOGIN PASSWORD '{password}';
                GRANT USAGE ON SCHEMA application_case TO {role};
                GRANT SELECT ON ALL TABLES IN SCHEMA application_case TO {role};
                GRANT INSERT ON application_case.dsa_prospect_bindings,application_case.dsa_prospect_confirmations,
                    application_case.dsa_prospect_events TO {role};
                GRANT UPDATE ON application_case.dsa_prospects TO {role};
                INSERT INTO application_case.dsa_prospects
                  (prospect_id,tenant_id,originating_dsa_actor_id,display_name,contact_email,state,version,created_at,updated_at)
                VALUES ('prospect-111111111111111111111111','T001','dsa-1','Synthetic','synthetic@example.test',
                  'Draft',1,clock_timestamp(),clock_timestamp());
                """);
            options.Username = role;
            options.Password = password;
            var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Monergy:ExecutionZone"] = "CI_EPHEMERAL",
                ["Monergy:Persistence:ApplicationCase:RuntimeConnections:T001"] = options.ConnectionString,
                ["Monergy:Persistence:ApplicationCase:RuntimeConnections:T002"] = options.ConnectionString
            }).Build();
            await using var store = new PostgresProspectHandoff(configuration,
                new HostingEnvironment { EnvironmentName = Environments.Production });
            var admin = new TenantAdminContext("T001", "admin-1", 1, "administrator");
            var request = new BindProspectRequest(Guid.NewGuid().ToString("N"), "actor-1");
            const string prospect = "prospect-111111111111111111111111";
            var binds = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ =>
                store.RecordBindingAsync(admin, prospect, request, () => Task.FromResult(admin), default)));
            Assert.Single(binds.Select(b => b.BindingId).Distinct());
            var conflict = await Assert.ThrowsAsync<ApplicationCaseException>(() =>
                store.RecordBindingAsync(admin, prospect, request with { ActorId = "actor-2" }, () => Task.FromResult(admin), default));
            Assert.Equal(409, conflict.Status);
            var customer = new CaseActorContext("T001", "actor-1", "customer-1", 1, 1, "customer");
            var proof = new ProspectRecipientProof("T001", "actor-1", "customer-1", Guid.NewGuid(), DateTimeOffset.UtcNow, "EMAIL");
            var mismatch = await Assert.ThrowsAsync<ApplicationCaseException>(() => store.ConfirmAsync(customer, prospect,
                binds[0].BindingId, () => Task.FromResult(proof with { ActorId = "actor-2" }),
                () => Task.FromResult(customer), default));
            Assert.Equal(403, mismatch.Status);
            var foreign = await Assert.ThrowsAsync<ApplicationCaseException>(() => store.ListAsync("T002", null, default));
            Assert.Equal("PROSPECT_STORAGE_INVALID", foreign.Code);
            var confirmations = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => store.ConfirmAsync(customer,
                prospect, binds[0].BindingId, () => Task.FromResult(proof), () => Task.FromResult(customer), default)));
            Assert.All(confirmations, value => Assert.Equal("Active", value.State));
            Assert.Equal(1L, await Scalar(owner, "SELECT count(*) FROM application_case.dsa_prospect_bindings"));
            Assert.Equal(1L, await Scalar(owner, "SELECT count(*) FROM application_case.dsa_prospect_confirmations"));
            Assert.Equal(4L, await Scalar(owner, "SELECT count(*) FROM application_case.dsa_prospect_events"));
            Assert.Equal(5, await Scalar(owner, "SELECT version FROM application_case.dsa_prospects"));
        }
        finally
        {
            await Execute(owner, "DROP SCHEMA application_case CASCADE");
            await Execute(owner, $"DROP ROLE IF EXISTS {role}");
        }
    }
}
