using Npgsql;
using Xunit;

namespace Monergy.ApplicationCase.Tests;

[Trait("Category", "Physical")]
public sealed class PostgresProspectHandoffMigrationTests
{
    private static string ConnectionString()
    {
        var value = Environment.GetEnvironmentVariable("MONERGY_PROSPECT_MIGRATION_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Dedicated migration test database is required.");
        var builder = new NpgsqlConnectionStringBuilder(value);
        if (builder.Database != "monergy_prospect_migration_test")
            throw new InvalidOperationException("Refusing a non-test database.");
        return value;
    }

    private static async Task Execute(NpgsqlConnection connection, string sql)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }

    private static async Task<object?> Scalar(NpgsqlConnection connection, string sql)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        return await command.ExecuteScalarAsync();
    }

    private static string Migration(string schema)
    {
        using var stream = typeof(PostgresProspectHandoffMigrationTests).Assembly
            .GetManifestResourceStream("ProspectVerificationMigration.sql")
            ?? throw new InvalidOperationException("Migration resource missing.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd().Replace("application_case.", schema + ".", StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task UpgradesLegacySchemaWithoutInventingVerification(bool hasLegacyConfirmation)
    {
        await using var connection = new NpgsqlConnection(ConnectionString());
        await connection.OpenAsync();
        var schema = "handoff_test_" + Guid.NewGuid().ToString("N");
        await Execute(connection, $"""
            CREATE SCHEMA {schema};
            CREATE TABLE {schema}.tenant_identity (
                singleton boolean PRIMARY KEY,
                schema_version integer NOT NULL CONSTRAINT tenant_identity_schema_version_check CHECK (schema_version=8));
            INSERT INTO {schema}.tenant_identity VALUES (true,8);
            CREATE TABLE {schema}.dsa_prospect_confirmations (binding_id text PRIMARY KEY);
            """);
        try
        {
            if (hasLegacyConfirmation)
                await Execute(connection, $"INSERT INTO {schema}.dsa_prospect_confirmations VALUES ('legacy')");
            if (hasLegacyConfirmation)
            {
                var error = await Assert.ThrowsAsync<PostgresException>(() => Execute(connection, Migration(schema)));
                Assert.Equal(PostgresErrorCodes.NotNullViolation, error.SqlState);
                await Execute(connection, "ROLLBACK");
                Assert.Equal(8, await Scalar(connection, $"SELECT schema_version FROM {schema}.tenant_identity"));
                Assert.Equal(0L, await Scalar(connection, $"""
                    SELECT count(*) FROM information_schema.columns
                    WHERE table_schema='{schema}' AND table_name='dsa_prospect_confirmations' AND column_name='verification_kind'
                    """));
            }
            else
            {
                await Execute(connection, Migration(schema));
                Assert.Equal(9, await Scalar(connection, $"SELECT schema_version FROM {schema}.tenant_identity"));
                await Execute(connection, $"INSERT INTO {schema}.dsa_prospect_confirmations VALUES ('email','EMAIL'),('local','LOCAL_TESTER')");
                var invalid = await Assert.ThrowsAsync<PostgresException>(() =>
                    Execute(connection, $"INSERT INTO {schema}.dsa_prospect_confirmations VALUES ('invalid','UNKNOWN')"));
                Assert.Equal(PostgresErrorCodes.CheckViolation, invalid.SqlState);
                var missing = await Assert.ThrowsAsync<PostgresException>(() =>
                    Execute(connection, $"INSERT INTO {schema}.dsa_prospect_confirmations VALUES ('missing',NULL)"));
                Assert.Equal(PostgresErrorCodes.NotNullViolation, missing.SqlState);
            }
        }
        finally
        {
            await Execute(connection, "ROLLBACK");
            await Execute(connection, $"DROP SCHEMA {schema} CASCADE");
        }
    }
}
