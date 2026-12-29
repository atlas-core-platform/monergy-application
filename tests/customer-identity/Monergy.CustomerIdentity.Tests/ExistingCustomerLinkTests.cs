using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Monergy.Platform;
using Monergy.Services.CustomerIdentity;
using Monergy.Services.CustomerIdentity.Application;
using Xunit;

namespace Monergy.CustomerIdentity.Tests;

public sealed class ExistingCustomerLinkTests
{
    private const string Operation = "11111111111111111111111111111111";
    private static readonly ExistingCustomerLinkRequest Input = new(Operation, "ci-11111111111111111111111111111111", "New Customer");

    [Theory]
    [InlineData("", "ci-11111111111111111111111111111111", "Customer")]
    [InlineData("not-a-guid", "ci-11111111111111111111111111111111", "Customer")]
    [InlineData(Operation, "bad actor", "Customer")]
    [InlineData(Operation, "ci-11111111111111111111111111111111", " Customer")]
    [InlineData(Operation, "ci-11111111111111111111111111111111", "")]
    public void StrictInputValidation(string operation, string actor, string name)
    {
        var error = Assert.Throws<TenantBoundaryException>(
            () => ExistingCustomerOnboarding.Validate(new(operation, actor, name)));
        Assert.Equal(400, error.Status);
    }

    [Fact]
    public async Task TenantAdminCanCreateOwnedCustomerAndReplayIdempotently()
    {
        await using var host = await Host.Start();
        var first = await host.Client.PostAsJsonAsync("owner-links", Input);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var receipt = await first.Content.ReadFromJsonAsync<ExistingCustomerLinkReceipt>();
        Assert.NotNull(receipt);
        Assert.Equal("T001", receipt.TenantId);
        Assert.Equal(Input.ActorId, receipt.ActorId);
        Assert.Equal("A900", receipt.RecordedBy);
        Assert.Equal(1, host.Repository.Writes);
        var replay = await host.Client.PostAsJsonAsync("owner-links", Input);
        Assert.Equal(HttpStatusCode.OK, replay.StatusCode);
        Assert.Equal(receipt, await replay.Content.ReadFromJsonAsync<ExistingCustomerLinkReceipt>());
        Assert.Equal(1, host.Repository.Writes);
    }

    [Fact]
    public async Task NonAdminCannotLinkIdentity()
    {
        await using var host = await Host.Start();
        host.Authority.Status = 403;
        var response = await host.Client.PostAsJsonAsync("owner-links", Input);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Equal(0, host.Repository.Writes);
        Assert.Equal(0, host.Eligibility.Calls);
    }

    [Fact]
    public async Task MemberWithoutCustomerRoleCannotBeLinked()
    {
        await using var host = await Host.Start();
        host.Eligibility.Deny = true;
        var response = await host.Client.PostAsJsonAsync("owner-links", Input);
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal(0, host.Repository.Writes);
    }

    [Fact]
    public async Task RejectsUnknownFieldsAndChangedOperation()
    {
        await using var host = await Host.Start();
        var bad = await host.Client.PostAsJsonAsync("owner-links",
            new { Input.OperationId, Input.ActorId, Input.DisplayName, customerId = "forged" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await host.Client.PostAsJsonAsync("owner-links", Input)).StatusCode);
        var changed = await host.Client.PostAsJsonAsync("owner-links", Input with { DisplayName = "Different" });
        Assert.Equal(HttpStatusCode.Conflict, changed.StatusCode);
        Assert.Equal(1, host.Repository.Writes);
    }

    [Theory]
    [InlineData("customer", "Active", true)]
    [InlineData("dsa", "Active", false)]
    [InlineData("customer", "Disabled", false)]
    public async Task AccessOwnerMustConfirmCurrentCustomerRoleAndActiveMember(
        string role, string status, bool allowed)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?>
            {
                ["Monergy:ExecutionZone"] = "LOCAL",
                ["Monergy:AccessIntegration:Enabled"] = "true",
                ["Monergy:AccessIntegration:MembershipToken"] = "testmembershiptoken012345678901234567890123456789"
            }).Build();
        using var client = new HttpClient(new EligibilityHandler(role, status, 3));
        using var verifier = new Monergy.Services.CustomerIdentity.Infrastructure.ExistingCustomerEligibility(
            configuration, client);
        var http = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        http.Request.Headers["X-Monergy-Tenant"] = "T001";
        http.Request.Headers["X-Monergy-Session"] = "admin-session";
        var admin = new TenantAdminContext("T001", "A900", 3, "TenantAdmin");
        if (allowed)
        {
            var member = await verifier.RequireAsync(http, admin, Input.ActorId, default);
            Assert.Equal(Input.ActorId, member.ActorId);
            Assert.Equal("customer@example.test", member.Email);
        }
        else
        {
            var error = await Assert.ThrowsAsync<TenantBoundaryException>(
                () => verifier.RequireAsync(http, admin, Input.ActorId, default));
            Assert.Equal(409, error.Status);
        }
    }

    [Fact]
    public async Task AccessOwnerPolicyDriftFailsClosed()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?>
            {
                ["Monergy:ExecutionZone"] = "LOCAL",
                ["Monergy:AccessIntegration:Enabled"] = "true",
                ["Monergy:AccessIntegration:MembershipToken"] = "testmembershiptoken012345678901234567890123456789"
            }).Build();
        using var verifier = new Monergy.Services.CustomerIdentity.Infrastructure.ExistingCustomerEligibility(
            configuration, new HttpClient(new EligibilityHandler("customer", "Active", 4)));
        var http = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        http.Request.Headers["X-Monergy-Tenant"] = "T001";
        http.Request.Headers["X-Monergy-Session"] = "admin-session";
        var error = await Assert.ThrowsAsync<TenantBoundaryException>(
            () => verifier.RequireAsync(http,
                new TenantAdminContext("T001", "A900", 3, "TenantAdmin"),
                Input.ActorId, default));
        Assert.Equal("CUSTOMER_POLICY_CHANGED", error.Code);
    }

    [Fact]
    public async Task AccessOwnerRejectsNonNormalizedMemberEmail()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?>
            {
                ["Monergy:ExecutionZone"] = "LOCAL",
                ["Monergy:AccessIntegration:Enabled"] = "true",
                ["Monergy:AccessIntegration:MembershipToken"] = "testmembershiptoken012345678901234567890123456789"
            }).Build();
        using var verifier = new Monergy.Services.CustomerIdentity.Infrastructure.ExistingCustomerEligibility(
            configuration, new HttpClient(new EligibilityHandler(
                "customer", "Active", 3, "Customer@Example.Test")));
        var http = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        http.Request.Headers["X-Monergy-Tenant"] = "T001";
        http.Request.Headers["X-Monergy-Session"] = "admin-session";

        var error = await Assert.ThrowsAsync<TenantBoundaryException>(
            () => verifier.RequireAsync(http,
                new TenantAdminContext("T001", "A900", 3, "TenantAdmin"),
                Input.ActorId, default));

        Assert.Equal("CUSTOMER_MEMBERSHIP_REQUIRED", error.Code);
        Assert.Equal(409, error.Status);
    }

    private sealed class EligibilityHandler(
        string role, string status, int version, string email = "customer@example.test") : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Assert.Equal("T001", request.Headers.GetValues("X-Monergy-Tenant").Single());
            Assert.Equal("admin-session", request.Headers.GetValues("X-Monergy-Session").Single());
            Assert.Equal("testmembershiptoken012345678901234567890123456789",
                request.Headers.GetValues("X-Monergy-Owner-Token").Single());
            var isRole = request.RequestUri!.AbsolutePath.EndsWith("/roles", StringComparison.Ordinal);
            object result = isRole
                ? new
                {
                    policyVersion = version,
                    items = new[] { new { id = "role-customer", code = role } },
                    nextCursor = (string?)null
                }
                : new
                {
                    policyVersion = version,
                    items = new[] {
                        new { actorId = Input.ActorId, normalizedEmail = email,
                            status, businessRoleId = "role-customer", tenantAdmin = false }
                    },
                    nextCursor = (string?)null
                };
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            { Content = JsonContent.Create(result) });
        }
    }

    private sealed class Eligibility : IExistingCustomerEligibility
    {
        public bool Deny;
        public int Calls;
        public Task<EligibleCustomerMember> RequireAsync(
            Microsoft.AspNetCore.Http.HttpContext http, TenantAdminContext admin,
            string actor, CancellationToken ct)
        {
            Calls++;
            if (Deny) throw new TenantBoundaryException("CUSTOMER_MEMBERSHIP_REQUIRED", 409);
            return Task.FromResult(new EligibleCustomerMember(actor, "customer@example.test", admin.PolicyVersion));
        }
    }

    private sealed class Repository : IExistingCustomerLinkRepository
    {
        private ExistingCustomerLinkReceipt? saved;
        public int Writes;
        public Task<ExistingCustomerLinkReceipt> CreateAsync(string tenant, string administrator,
            EligibleCustomerMember member, ExistingCustomerLinkRequest request, CancellationToken ct)
        {
            if (saved is not null)
            {
                if (saved.OperationId != request.OperationId || saved.ActorId != request.ActorId ||
                    saved.DisplayName != request.DisplayName || saved.RecordedBy != administrator)
                    throw new TenantBoundaryException("CUSTOMER_LINK_OPERATION_CONFLICT", 409);
                return Task.FromResult(saved);
            }
            Writes++;
            saved = new(tenant, "customer-11111111111111111111111111111111", member.ActorId,
                member.Email, request.DisplayName, request.OperationId, administrator, member.PolicyVersion, DateTimeOffset.UtcNow);
            return Task.FromResult(saved);
        }
    }

    private sealed class Authority : HttpMessageHandler
    {
        public int Status = 200;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var tenant = request.Headers.GetValues("X-Monergy-Tenant").Single();
            return Task.FromResult(new HttpResponseMessage((HttpStatusCode)Status)
            {
                Content = JsonContent.Create(Status == 200
                    ? (object)new TenantAdminContext(tenant, "A900", 1, "TenantAdmin")
                    : new { error = "TENANT_ADMIN_REQUIRED" })
            });
        }
    }

    private sealed class Host(WebApplication app, HttpClient client,
        Repository repository, Eligibility eligibility, Authority authority) : IAsyncDisposable
    {
        public HttpClient Client => client;
        public Repository Repository => repository;
        public Eligibility Eligibility => eligibility;
        public Authority Authority => authority;
        public static async Task<Host> Start()
        {
            var builder = WebApplication.CreateBuilder(
                new WebApplicationOptions { EnvironmentName = "Development" });
            builder.Logging.ClearProviders();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            var repository = new Repository();
            var eligibility = new Eligibility();
            var authority = new Authority();
            var configuration = new ConfigurationBuilder().AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["Monergy:ExecutionZone"] = "CI_EPHEMERAL"
                }).Build();
            builder.Services.AddSingleton(new TenantAccessClient(configuration, new HttpClient(authority)));
            builder.Services.AddSingleton<IExistingCustomerEligibility>(eligibility);
            builder.Services.AddSingleton<IExistingCustomerLinkRepository>(repository);
            var app = builder.Build();
            app.MapExistingCustomerLink();
            await app.StartAsync();
            var url = app.Services.GetRequiredService<IServer>()
                .Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            var client = new HttpClient { BaseAddress = new Uri(url + "/local/v1/administration/customers/") };
            client.DefaultRequestHeaders.Add("X-Monergy-Tenant", "T001");
            client.DefaultRequestHeaders.Add("X-Monergy-Session", "admin-session");
            return new(app, client, repository, eligibility, authority);
        }
        public async ValueTask DisposeAsync() { client.Dispose(); await app.DisposeAsync(); }
    }
}
