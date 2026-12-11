using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Monergy.Platform;
using Xunit;

namespace Monergy.AccessIntegration.Tests;

public sealed class TenantBoundaryTests
{
    [Theory]
    [InlineData(true, "T001", "Allow", 200)]
    [InlineData(true, "T001", "Deny", 403)]
    [InlineData(true, "T002", "Allow", 503)]
    [InlineData(false, "T001", "Allow", 403)]
    public async Task NewCustomersRequireMatchingCurrentOwnerDecision(bool relationships, string decisionTenant, string outcome, int expected)
    {
        var invoked = false;
        var options = Options();
        var middleware = new TenantBoundaryMiddleware(_ => { invoked = true; return Task.CompletedTask; }, new()
        {
            Service = options.Service,
            CapabilityPrefix = options.CapabilityPrefix,
            ProbeUrl = options.ProbeUrl,
            CustomerTenants = options.CustomerTenants,
            CustomerRelationships = relationships
        });
        var http = Http(); http.Request.Path = "/contracts/cid-021/v1";
        http.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes("""
            {"contractName":"GetDocument","security":{"actor":{"actorId":"A100","authenticationContextId":"token"},"access":{"customerId":"customer-new"}},"payload":{"customerId":"customer-new","documentId":"D001"}}
            """));
        using var client = Client(new CustomerAccessDecision("decision-new", outcome, decisionTenant, "A100", "customer-new", "evidence.document.read",
            "customer-advice", "Granted", "Self", 3, 2, 1, 0, DateTimeOffset.UtcNow));
        await middleware.InvokeAsync(http, client);
        Assert.Equal(expected, http.Response.StatusCode); Assert.Equal(expected == 200, invoked);
    }

    [Theory]
    [InlineData("Allow", "C001", 1, 200)]
    [InlineData("Deny", "C001", 1, 403)]
    [InlineData("Allow", "C002", 1, 503)]
    [InlineData("Allow", "C001", 0, 503)]
    public async Task RelationshipModeUsesBoundCustomerConsentDecisionWithoutLegacyFallback(string outcome, string customer, long consentVersion, int expected)
    {
        var invoked = false;
        var options = Options();
        var middleware = new TenantBoundaryMiddleware(http => { invoked = true; return Task.CompletedTask; }, new()
        {
            Service = options.Service,
            CapabilityPrefix = options.CapabilityPrefix,
            ProbeUrl = options.ProbeUrl,
            CustomerTenants = options.CustomerTenants,
            CustomerRelationships = true,
        });
        var http = Http(); http.Request.Path = "/contracts/cid-021/v1";
        http.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes("""
            {"contractName":"GetDocument","security":{"actor":{"actorId":"A100","authenticationContextId":"token"},"access":{"customerId":"C001"}},"payload":{"customerId":"C001","documentId":"D001"}}
            """));
        using var client = Client(new CustomerAccessDecision("decision-1", outcome, "T001", "A100", customer, "evidence.document.read",
            "customer-advice", outcome == "Allow" ? "Granted" : "ConsentRequired", "Advisor", 3, 2, 1, consentVersion, DateTimeOffset.UtcNow));
        await middleware.InvokeAsync(http, client);
        Assert.Equal(expected, http.Response.StatusCode); Assert.Equal(expected == 200, invoked);
    }

    [Fact]
    public async Task EvidenceLibraryReevaluatesCustomerReadAuthorityAtOwnerBoundary()
    {
        TenantBoundaryProof? proof = null;
        var options = Options();
        var middleware = new TenantBoundaryMiddleware(http =>
        {
            proof = http.Features.Get<TenantBoundaryProof>();
            return Task.CompletedTask;
        }, new()
        {
            Service = options.Service,
            CapabilityPrefix = options.CapabilityPrefix,
            ProbeUrl = options.ProbeUrl,
            CustomerTenants = options.CustomerTenants,
            CustomerRelationships = true,
        });
        var http = Http();
        http.Request.Path = "/contracts/app-02/evidence-list/v1";
        http.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes("""
            {"contractName":"ListCustomerEvidence","security":{"actor":{"actorId":"A100","authenticationContextId":"token"},"access":{"customerId":"C001"}},"payload":{"customerId":"C001","limit":100}}
            """));
        using var client = Client(new CustomerAccessDecision(
            "decision-library", "Allow", "T001", "A100", "C001", "evidence.document.read",
            "customer-advice", "Granted", "Self", 3, 2, 1, 0, DateTimeOffset.UtcNow));

        await middleware.InvokeAsync(http, client);

        Assert.Equal(200, http.Response.StatusCode);
        Assert.NotNull(proof);
        Assert.Equal("evidence.document.read", proof.CapabilityId);
        Assert.Equal("C001", proof.CustomerId);
    }

    [Theory]
    [InlineData(true, "Allow", 200)]
    [InlineData(true, "Deny", 403)]
    [InlineData(false, "Allow", 403)]
    public async Task DsaDocumentSubmissionRequiresWorkloadCredentialAndCurrentDsaAuthority(
        bool validWorkload, string outcome, int expected)
    {
        var invoked = false;
        const string token = "dddddddddddddddddddddddddddddddd";
        var options = Options();
        var middleware = new TenantBoundaryMiddleware(_ => { invoked = true; return Task.CompletedTask; }, new()
        {
            Service = options.Service,
            CapabilityPrefix = options.CapabilityPrefix,
            ProbeUrl = options.ProbeUrl,
            CustomerTenants = options.CustomerTenants,
            CustomerRelationships = true,
            DsaDelegationToken = token,
        });
        var http = Http();
        http.Request.Path = "/contracts/cid-020/v1";
        if (validWorkload) http.Request.Headers["X-Monergy-Product-Token"] = token;
        http.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes("""
            {"contractName":"CreateDocumentVersion","security":{"actor":{"actorId":"A400","authenticationContextId":"token"},"workload":{"workloadIdentityId":"local-uat-workspace:T001"},"access":{"purpose":"dsa-document-submission:case-one","consentReferenceId":"dsa-document-submission:case-one","customerId":"C001"}},"payload":{"customerId":"C001","documentId":"document-one"}}
            """));
        using var client = Client(new TenantAccessDecision("decision-dsa", outcome, "T001", "A400",
            "application-case.case.accept", null, null, outcome == "Allow" ? "Granted" : "NotGranted",
            3, 2, "catalog", DateTimeOffset.UtcNow, null, "NoCache", "correlation-dsa"));

        await middleware.InvokeAsync(http, client);

        Assert.Equal(expected, http.Response.StatusCode);
        Assert.Equal(expected == 200, invoked);
    }

    [Theory]
    [InlineData("/contracts/cid-044/v1", "Allow", 200)]
    [InlineData("/contracts/cid-044/v1", "Deny", 403)]
    [InlineData("/contracts/cid-046/v1", "Allow", 200)]
    [InlineData("/contracts/cid-046/v1", "Deny", 403)]
    public async Task SearchRetrievalAndRefreshRequireCurrentSearchAuthority(string path, string outcome, int status)
    {
        TenantBoundaryProof? proof = null;
        var options = Options();
        var middleware = new TenantBoundaryMiddleware(http => { proof = http.Features.Get<TenantBoundaryProof>(); return Task.CompletedTask; }, new()
        {
            Service = "search-retrieval",
            CapabilityPrefix = "search",
            ProbeUrl = options.ProbeUrl,
            CustomerTenants = options.CustomerTenants,
            CustomerRelationships = true,
        });
        var http = Http(); http.Request.Path = path;
        http.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes("""
            {"contractName":"IndexRefreshRequested","security":{"actor":{"actorId":"A100","authenticationContextId":"token"},"access":{"customerId":"C001"}},"payload":{"customerId":"C001"}}
            """));
        using var client = Client(new CustomerAccessDecision("decision-search", outcome, "T001", "A100", "C001", "search.query.execute",
            "customer-advice", "Granted", "Self", 3, 2, 1, 0, DateTimeOffset.UtcNow));
        await middleware.InvokeAsync(http, client);
        Assert.Equal(status, http.Response.StatusCode);
        if (status == 200) Assert.Equal("search.query.execute", proof!.CapabilityId);
        else Assert.Null(proof);
    }

    [Fact]
    public async Task AdministratorContextRejectsAnotherTenantAndMissingHeaders()
    {
        using var client = Client(new TenantAdminContext("T002", "A900", 3, "TenantAdmin"));
        var error = await Assert.ThrowsAsync<TenantBoundaryException>(() => client.RequireAdministratorAsync(Http()));
        Assert.Equal(503, error.Status);
        var missing = new DefaultHttpContext();
        error = await Assert.ThrowsAsync<TenantBoundaryException>(() => client.RequireAdministratorAsync(missing));
        Assert.Equal(401, error.Status);
    }

    [Fact]
    public async Task DecisionCannotBeReusedForAnotherResourceOrExpiredTimestamp()
    {
        var request = new TenantAccessRequest("evidence.document.read", "document", "D001");
        using var wrong = Client(Decision() with { ResourceId = "D002" });
        Assert.Equal(503, (await Assert.ThrowsAsync<TenantBoundaryException>(() => wrong.EvaluateAsync(Http(), request))).Status);
        using var stale = Client(Decision() with { EvaluatedAt = DateTimeOffset.UtcNow.AddMinutes(-1) });
        Assert.Equal(503, (await Assert.ThrowsAsync<TenantBoundaryException>(() => stale.EvaluateAsync(Http(), request))).Status);
        using var duplicate = Client(Decision());
        var http = Http(); http.Request.Headers.Append("X-Monergy-Tenant", "T002");
        Assert.Equal(401, (await Assert.ThrowsAsync<TenantBoundaryException>(() => duplicate.EvaluateAsync(http, request))).Status);
    }

    [Theory]
    [InlineData("T002", "A100", "token", 403)]
    [InlineData("T001", "forged", "token", 403)]
    [InlineData("T001", "A100", "forged", 403)]
    [InlineData("T001", "A100", "token", 200)]
    public async Task ContractRequiresCustomerBindingAndCanonicalActor(string tenant, string actor, string bodySession, int expected)
    {
        var invoked = false;
        var middleware = new TenantBoundaryMiddleware(http => { invoked = true; Assert.NotNull(http.Features.Get<TenantBoundaryProof>()); return Task.CompletedTask; }, Options());
        var http = Http(); http.Request.Headers["X-Monergy-Tenant"] = tenant; http.Request.Path = "/contracts/cid-021/v1";
        http.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes($$$"""
            {"contractName":"GetDocument","security":{"actor":{"actorId":"{{{actor}}}","authenticationContextId":"{{{bodySession}}}"},"access":{"customerId":"C001"}},"payload":{"customerId":"C001","documentId":"D001"}}
            """));
        using var client = Client(Decision());
        await middleware.InvokeAsync(http, client);
        Assert.Equal(expected, http.Response.StatusCode); Assert.Equal(expected == 200, invoked);
    }

    [Theory]
    [InlineData("T001", 200)]
    [InlineData("T002", 403)]
    public async Task RecordedWorkspaceTenantMustMatchTheAuthenticatedTransport(string workloadTenant, int expected)
    {
        var invoked = false;
        var middleware = new TenantBoundaryMiddleware(_ => { invoked = true; return Task.CompletedTask; }, Options());
        var http = Http(); http.Request.Path = "/contracts/cid-021/v1";
        http.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes($$$"""
            {"contractName":"GetDocument","security":{"actor":{"actorId":"A100","authenticationContextId":"token"},"workload":{"workloadIdentityId":"local-uat-workspace:{{{workloadTenant}}}"},"access":{"customerId":"C001"}},"payload":{"customerId":"C001","documentId":"D001"}}
            """));
        using var client = Client(Decision()); await middleware.InvokeAsync(http, client);
        Assert.Equal(expected, http.Response.StatusCode); Assert.Equal(expected == 200, invoked);
    }

    [Theory]
    [InlineData("/contracts/cid-022/v1", "{}", 503)]
    [InlineData("/local/v1/tenant-access/check", "{\"capabilityId\":\"audit.evidence.read\",\"resourceType\":null,\"resourceId\":null}", 400)]
    [InlineData("/local/v1/tenant-access/check", "{\"capabilityId\":\"evidence.document.read\",\"capabilityId\":\"evidence.document.read\",\"resourceType\":\"document\",\"resourceId\":\"D001\"}", 400)]
    public async Task UnknownContractOtherServiceAndAmbiguousJsonFailClosed(string path, string body, int expected)
    {
        var middleware = new TenantBoundaryMiddleware(_ => throw new InvalidOperationException("Owner must not execute."), Options());
        var http = Http(); http.Request.Path = path; http.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
        using var client = Client(Decision()); await middleware.InvokeAsync(http, client);
        Assert.Equal(expected, http.Response.StatusCode);
    }

    [Fact]
    public async Task CapabilityProbeReturnsDecisionWithoutExecutingBusinessOperation()
    {
        var middleware = new TenantBoundaryMiddleware(_ => throw new InvalidOperationException("Probe must not execute."), Options());
        var http = Http(); http.Request.Path = "/local/v1/tenant-access/check";
        http.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes("{\"capabilityId\":\"evidence.document.read\",\"resourceType\":\"document\",\"resourceId\":\"D001\"}"));
        using var client = Client(Decision()); await middleware.InvokeAsync(http, client);
        Assert.Equal(200, http.Response.StatusCode); http.Response.Body.Position = 0;
        using var body = await System.Text.Json.JsonDocument.ParseAsync(http.Response.Body);
        Assert.False(body.RootElement.GetProperty("operationExecuted").GetBoolean());
    }

    [Fact]
    public async Task CustomerOwnerClientDoesNotMutateOrDisposeAnInjectedStartedClient()
    {
        using var httpClient = new HttpClient(new ResponseHandler(new { ready = true }));
        using (var response = await httpClient.GetAsync("http://127.0.0.1/health/ready"))
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var owner = new CustomerOwnerClient(OwnerConfiguration(), httpClient);
        owner.Dispose();

        using var afterOwnerDisposal = await httpClient.GetAsync("http://127.0.0.1/health/ready");
        Assert.Equal(HttpStatusCode.OK, afterOwnerDisposal.StatusCode);
    }

    [Fact]
    public void CustomerOwnerClientAllowsPhysicalOwnerPersistenceInLocalComposition()
    {
        var values = OwnerConfiguration().AsEnumerable()
            .Where(item => item.Value is not null)
            .ToDictionary(item => item.Key, item => item.Value, StringComparer.OrdinalIgnoreCase);
        values["Monergy:Persistence:Provider"] = PhysicalPersistenceGuard.Provider;
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(values).Build();

        using var client = new HttpClient(new ResponseHandler(new { ready = true }));
        using var owner = new CustomerOwnerClient(configuration, client);
    }

    private static TenantBoundaryOptions Options() => new() { Service = "evidence", CapabilityPrefix = "evidence.", ProbeUrl = "http://127.0.0.1:5111/", CustomerTenants = new Dictionary<string, string> { ["C001"] = "T001" } };
    private static IConfiguration OwnerConfiguration() => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
    {
        ["Monergy:ExecutionZone"] = "CI_EPHEMERAL",
        ["Monergy:AccessIntegration:Enabled"] = "true",
        ["Monergy:AccessIntegration:CustomerIdentityUrl"] = "http://127.0.0.1:5101/",
        ["Monergy:AccessIntegration:AccessManagementUrl"] = "http://127.0.0.1:5088/",
        ["Monergy:AccessIntegration:CustomerContextToken"] = new string('a', 32),
        ["Monergy:AccessIntegration:CustomerIdentityToken"] = new string('b', 32),
        ["Monergy:AccessIntegration:MembershipToken"] = new string('c', 32),
    }).Build();
    private static DefaultHttpContext Http()
    {
        var http = new DefaultHttpContext(); http.Request.Method = "POST";
        http.Request.Headers["X-Monergy-Tenant"] = "T001"; http.Request.Headers["X-Monergy-Session"] = "token";
        http.Response.Body = new MemoryStream(); return http;
    }
    private static TenantAccessDecision Decision() => new("decision-1", "Allow", "T001", "A100", "evidence.document.read", "document", "D001", "Granted", 3, 2, "catalog", DateTimeOffset.UtcNow, null, "NoCache", "correlation-1");
    private static TenantAccessClient Client(object value) => new(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Monergy:ExecutionZone"] = "CI_EPHEMERAL" }).Build(), new HttpClient(new ResponseHandler(value)));
    private sealed class ResponseHandler(object value) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(value) });
    }
}
