"""Actual owner/process acceptance for the explicitly disposable onboarding CI profile.
Run after verify-uat.py. This is destructive fixture work, never a retained UAT profile.
"""
import datetime
import base64
import hashlib
import json
import os
import pathlib
import subprocess
import time
import urllib.error
import urllib.request

root = pathlib.Path(__file__).resolve().parents[2]
folder = root / '.artifacts/uat/ci'
profile = json.loads((folder / 'profile.json').read_text())
assert profile.get('onboarding') is True
assert os.environ.get('MONERGY_UAT_DISPOSABLE') == profile['instanceId'], 'Explicit disposable instance authorization required'
base = 'http://127.0.0.1:' + str(profile['port'])
# Match the PowerShell launcher: both profile-specific services share workspace's
# network namespace and must be included in a full down/up restart.
compose_command = ['docker', 'compose', '--env-file', str(folder / 'compose.env'),
                   '-f', str(root / 'build/uat/compose.yml'), '--project-name',
                   'monergy-uat-' + profile['instanceId'][:8],
                   '--profile', 'document-security', '--profile', 'onboarding']
checks = 0


def call(path, method='GET', body=None, session=None, headers=None, status=200, entry=None):
    global checks
    fields = {'Content-Type': 'application/json', **(headers or {})}
    if session:
        fields.update({'X-Monergy-Tenant': session['tenantId'], 'X-Monergy-Session': session['authenticationContextId']})
    if entry is None:
        entry = ('127.0.0.1' if path.startswith('/health/') else
                 (session['tenantId'] if session else 'T001').lower() + '.localhost')
    fields['Host'] = entry + ':' + str(profile['port'])
    request = urllib.request.Request(base + path, method=method, headers=fields, data=None if body is None else json.dumps(body).encode())
    try:
        response = urllib.request.urlopen(request, timeout=20)
    except urllib.error.HTTPError as error:
        response = error
    raw = response.read()
    assert response.status == status, (path, response.status, status)
    checks += 1
    return json.loads(raw) if raw else None


def login(actor='A900', tenant='T001'):
    identity = next(value for value in profile['identities'] if value['tenantId'] == tenant and value['actorId'] == actor)
    return call('/identity-api/local/v1/tenant-sessions', 'POST', {'tenantId': tenant}, headers={'X-Monergy-Reference-Authentication': identity['token']}, entry=tenant.lower() + '.localhost')


def admin(path, method='GET', body=None, status=200):
    return call('/access-api/v1/administration/' + path, method, body, owner, status=status)


def revision():
    return admin('context')['policyVersion']


def member(actor, role):
    return admin('members/' + actor, 'PUT', {'expectedPolicyVersion': revision(), 'businessRoleId': role, 'active': True, 'tenantAdmin': False})


def compose(*args):
    subprocess.run(compose_command + list(args), check=True, stdout=subprocess.DEVNULL, timeout=180)


def ready():
    for _ in range(90):
        try:
            call('/health/ready')
            return
        # A restarting gateway can reset an accepted connection before responding.
        except (AssertionError, urllib.error.URLError, TimeoutError, ConnectionError):
            time.sleep(1)
    raise AssertionError('Onboarding UAT readiness timed out')


def sql(database, query):
    # Cluster-owner fixture injection only, bounded to this disposable CI instance.
    assert database in {'uat_consent_t001', 'uat_customer_identity_t001', 'uat_am_t001', 'uat_audit_t001',
                        'uat_application_case_t001'}
    return subprocess.run(compose_command + ['exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', database, '-At', '-v', 'ON_ERROR_STOP=1', '-c', query],
                          check=True, capture_output=True, text=True, timeout=30).stdout.strip()


def envelope(session, name, payload, customer='reference-customer', key=None):
    return {'contractName': name, 'contractVersion': '1.0.0', 'requestId': 'onboarding-' + name, 'correlationId': 'onboarding-acceptance', 'causationId': None, 'idempotencyKey': key,
            'security': {'actor': {'actorId': session['actorId'], 'actorType': 'HUMAN', 'authenticatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'authenticationContextId': session['authenticationContextId']},
                         'workload': {'workloadId': 'onboarding-uat', 'workloadIdentityId': 'reference-workload'},
                         'access': {'purpose': 'CUSTOMER_ADVICE', 'consentReferenceId': None, 'authorizationContextId': 'reference-authorization', 'customerId': customer}}, 'payload': payload}


def evaluate(session, capability='financial-profile.profile.read', customer='reference-customer', status=200):
    return call('/access-api/v1/authorization/customer-evaluations', 'POST', {'capabilityId': capability, 'customerId': customer, 'purpose': 'customer-advice'}, session, status=status)


def consent_version(session):
    return call('/consent-api/local/v1/consents/customers/reference-customer', session=session)['version']


def grant(session, request_id):
    return {'requestId': request_id, 'expectedVersion': consent_version(session), 'customerId': 'reference-customer', 'actorId': 'A300', 'purpose': 'customer-advice',
            'capabilityIds': ['financial-profile.profile.read', 'search.query.execute', 'evidence.document.read', 'reporting.report.generate', 'reporting.report.read'],
            'expiresAt': (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=1)).isoformat()}


ready()
owner = login()
other_admin = login(tenant='T002')
case_customer = login('A100')
dsa = login('A400')

# The Customer → DSA journey is owned durably by Application & Case. Restarting
# that owner must preserve both the case and its immutable lifecycle history.
case_created = call('/case-api/local/v1/cases/me', 'POST', {'operationId': 'a' * 32}, case_customer)
assert case_created['state'] == 'Submitted' and case_created['dataDurability'] == 'Durable test data'
dsa_queue = call('/case-api/local/v1/cases/work', session=dsa)
assert len(dsa_queue['items']) == 1 and dsa_queue['items'][0]['caseId'] == case_created['caseId']
case_accepted = call('/case-api/local/v1/cases/' + case_created['caseId'] + '/accept', 'POST',
                     {'operationId': 'b' * 32, 'expectedVersion': 1}, dsa)
assert case_accepted['state'] == 'Accepted' and case_accepted['assignedToMe'] is True
compose('restart', 'application-case')
ready()
customer_cases = call('/case-api/local/v1/cases/me', session=case_customer)
assert len(customer_cases['items']) == 1 and customer_cases['items'][0]['state'] == 'Accepted'
case_history = call('/case-api/local/v1/cases/me/' + case_created['caseId'] + '/history', session=case_customer)
assert [event['action'] for event in case_history['events']] == ['Submitted', 'Accepted']
assert case_history['dataDurability'] == 'Durable test data'

role = next(item['id'] for item in admin('roles')['items'] if item['code'] == 'uat-boundary-tester')
for actor in ('A100', 'A200'):
    member(actor, role)
customer = login('A100')
second_customer = login('A200')
advisor_role = next(item['id'] for item in admin('roles')['items'] if item['code'] == 'financial-advisor')
advisor = login('A300')

def approve_advisor(session, operation_id, decision_id):
    target = '/access-api/v1/advisor/access-request'
    assert call(target, session=session)['hasAccess'] is False
    request = call(target, 'POST', {'operationId': operation_id}, session)
    assert request['state'] == 'Submitted'
    approved = admin('access-requests/' + request['requestId'] + '/approve', 'POST', {'operationId': decision_id})
    assert approved['state'] == 'Fulfilled'
    session = login('A300')
    assert call(target, session=session)['hasAccess'] is True
    return session

advisor = approve_advisor(advisor, '1' * 32, '2' * 32)

# Product entry resolves the customer from the trusted session and never from a browser-selected ID.
call('/product-api/v1/context', status=401)
call('/product-api/v1/context', session=owner, status=403)
product_context = call('/product-api/v1/context', session=customer)
assert product_context['customerId'] == 'reference-customer' and product_context['actorId'] == 'A100'
assert product_context['dataDurability'] == 'Temporary data' and product_context['productionAccepted'] is False
assert 'evidence.document.upload' in product_context['capabilities']
assert 'evidence.document.read' in product_context['capabilities']
assert 'document-intelligence.document.process' in product_context['capabilities']
assert 'financial-profile.profile.read' in product_context['capabilities']
assert 'financial-profile.profile.update' in product_context['capabilities']
assert call('/product-api/v1/context', session=second_customer)['customerId'] == 'C001'
product_operation = 'a' * 32
product_source = b'INCOME|Employment income|125000|USD|2026-10-01|line 1|0.98\nEXPENSE|Housing|24000|USD|2026-10-01|line 2|0.95'
product_upload = {'operationId': product_operation, 'originalFileName': 'customer-statement.txt',
                  'contentType': 'text/plain', 'contentBase64': base64.b64encode(product_source).decode()}
call('/product-api/v1/evidence', 'POST', product_upload, status=401)
call('/product-api/v1/evidence', 'POST', product_upload, owner, status=403)
call('/product-api/v1/evidence', 'POST', {**product_upload, 'operationId': 'b' * 32,
     'contentType': 'application/pdf'}, customer, status=400)
product_receipt = call('/product-api/v1/evidence', 'POST', product_upload, customer)
assert product_receipt['documentId'] == 'document-' + product_operation and product_receipt['version'] == 1
assert product_receipt['dataDurability'] == 'Temporary data' and 'contentReference' not in product_receipt
assert call('/product-api/v1/evidence', 'POST', product_upload, customer) == product_receipt
call('/product-api/v1/evidence', 'POST', {**product_upload, 'contentBase64': base64.b64encode(b'Different content.').decode()}, customer, status=409)
product_metadata = {'documentId': product_receipt['documentId'], 'customerId': 'reference-customer'}
assert call('/contracts/cid-021/v1', 'POST', envelope(customer, 'GetEvidenceMetadata', product_metadata), customer)['data']['versions'][0]['originalFileName'] == 'customer-statement.txt'
call('/product-api/v1/evidence', session=owner, status=403)
product_library = call('/product-api/v1/evidence', session=customer)
assert product_library['dataDurability'] == 'Temporary data' and len(product_library['items']) == 1
assert product_library['items'][0]['documentVersionId'] == product_receipt['documentVersionId']
assert product_library['items'][0]['contentSha256'] == product_receipt['contentSha256']
assert 'contentReference' not in product_library['items'][0]
assert call('/product-api/v1/evidence', session=second_customer)['items'] == []

# T1-15 exposes Evidence-owned version history only through the current Customer boundary.
version_history_path = '/product-api/v1/evidence/' + product_receipt['documentId'] + '/versions'
call(version_history_path, status=401)
call(version_history_path, session=owner, status=403)
call(version_history_path, session=second_customer, status=404)
version_history = call(version_history_path, session=customer)
assert version_history['documentId'] == product_receipt['documentId']
assert version_history['dataDurability'] == 'Temporary data'
assert len(version_history['versions']) == 1
assert version_history['versions'][0]['documentVersionId'] == product_receipt['documentVersionId']
assert version_history['versions'][0]['evidenceId'] == product_receipt['evidenceId']
assert version_history['versions'][0]['version'] == 1
assert version_history['versions'][0]['originalFileName'] == 'customer-statement.txt'
assert version_history['versions'][0]['sourceName'] == 'Customer upload'
assert version_history['versions'][0]['contentSha256'] == product_receipt['contentSha256']
assert 'contentReference' not in version_history['versions'][0]

# APP-03 schedules an owner-governed job, resolves the exact Evidence version and returns only candidate facts.
processing_path = '/product-api/v1/evidence/' + product_receipt['documentVersionId'] + '/processing'
processing_operation = 'c' * 32
call(processing_path, 'POST', {'operationId': processing_operation}, status=401)
call(processing_path, 'POST', {'operationId': processing_operation}, owner, status=403)
call(processing_path, 'POST', {'operationId': processing_operation}, second_customer, status=404)
processing = call(processing_path, 'POST', {'operationId': processing_operation}, customer)
assert processing['job']['jobId'] == 'job-processing-' + processing_operation
assert processing['job']['ownerService'] == 'Document Intelligence Service'
assert processing['processing'] is None and processing['facts'] == []
status_path = '/product-api/v1/processing/' + processing['job']['jobId']
call(status_path, status=401)
for _ in range(40):
    processing = call(status_path, session=customer)
    if processing['job']['state'] in {'Completed', 'Failed', 'Cancelled'}:
        break
    time.sleep(.25)
assert processing['job']['state'] == 'Completed', processing
assert processing['processing']['state'] == 'Completed'
assert [(fact['factType'], fact['label']) for fact in processing['facts']] == [
    ('INCOME', 'Employment income'), ('EXPENSE', 'Housing')]
assert all(fact['documentVersionId'] == product_receipt['documentVersionId'] for fact in processing['facts'])
assert all('content' not in fact and 'contentReference' not in fact for fact in processing['facts'])
job_audit_count = '0'
for _ in range(20):
    job_audit_count = sql('uat_audit_t001', "SELECT count(*) FROM audit.evidence WHERE source_event_id LIKE 'job-processing-cccccccccccccccccccccccccccccccc:CID-05%';")
    if job_audit_count == '2':
        break
    time.sleep(.25)
assert job_audit_count == '2', job_audit_count
replayed = call(processing_path, 'POST', {'operationId': processing_operation}, customer)
assert replayed['job']['jobId'] == processing['job']['jobId']

# T1-14 recovers the customer's durable document-processing activity independently of the review drawer.
processing_activity_path = '/product-api/v1/processing-activity'
call(processing_activity_path, status=401)
call(processing_activity_path, session=owner, status=403)
assert call(processing_activity_path, session=second_customer)['items'] == []
processing_activity = call(processing_activity_path, session=customer)
activity_item = next(item for item in processing_activity['items']
                     if item['jobId'] == processing['job']['jobId'])
assert activity_item['documentVersionId'] == product_receipt['documentVersionId']
assert activity_item['state'] == 'Completed'
assert activity_item['attempt'] >= 1
assert activity_item['updatedAt']
assert 'failureCode' not in activity_item and 'retryable' not in activity_item
assert processing_activity['dataDurability'] == 'Temporary data'

# T1-17 reopens a completed processing result through read-only job + Evidence access.
processing_result_path = '/product-api/v1/processing-result/' + processing['job']['jobId']
call(processing_result_path, status=401)
call(processing_result_path, session=owner, status=403)
call(processing_result_path, session=second_customer, status=404)
processing_result = call(processing_result_path, session=customer)
assert processing_result['jobId'] == processing['job']['jobId']
assert processing_result['documentVersionId'] == product_receipt['documentVersionId']
assert processing_result['state'] == 'Completed'
assert processing_result['dataDurability'] == 'Temporary data'
assert [(fact['factType'], fact['label']) for fact in processing_result['facts']] == [
    ('INCOME', 'Employment income'), ('EXPENSE', 'Housing')]
assert all(fact['documentVersionId'] == product_receipt['documentVersionId']
           for fact in processing_result['facts'])
# Later OCR increments use extractionVersion to identify recovered document types.
# Require the exact bounded projection of the customer's original completed facts;
# no customer/Evidence identifiers, validation version or security internals are exposed.
recovered_fact_fields = {
    'sourceFactId', 'factType', 'label', 'candidateValue', 'currency', 'effectiveDate',
    'sourceLocation', 'confidence', 'documentVersionId', 'extractionVersion',
}
assert all(fact['extractionVersion'] for fact in processing['facts'])
assert processing_result['facts'] == [
    {field: fact[field] for field in recovered_fact_fields} for fact in processing['facts']]
assert 'failureCode' not in processing_result and 'retryable' not in processing_result

# T1-18 resumes Financial review from the durable completed processing result.
# Candidate facts remain review-only until the customer explicitly confirms selected items.
financial_before = call('/product-api/v1/financial-profile', session=customer)
assert financial_before['revision'] == 0 and financial_before['facts'] == []
assert call('/product-api/v1/financial-profile', session=second_customer)['facts'] == []
promotion_path = '/product-api/v1/financial-profile/from-processing/' + processing['job']['jobId']
promotion_operation = 'd' * 32
source_fact_ids = [fact['sourceFactId'] for fact in processing['facts']]
promotion_body = {'operationId': promotion_operation, 'sourceFactIds': source_fact_ids}
call(promotion_path, 'POST', promotion_body, status=401)
call(promotion_path, 'POST', promotion_body, owner, status=403)
promoted = call(promotion_path, 'POST', promotion_body, customer)
assert promoted['confirmed'] == 2
assert promoted['profile']['revision'] == 1 and len(promoted['profile']['facts']) == 2
assert [(fact['factType'], fact['label']) for fact in promoted['profile']['facts']] == [
    ('EXPENSE', 'Housing'), ('INCOME', 'Employment income')]
assert all(fact['source']['sourceName'] == 'customer-statement.txt' for fact in promoted['profile']['facts'])
assert all(fact['source']['documentVersion'] == product_receipt['documentVersionId'] for fact in promoted['profile']['facts'])
assert sorted(fact['source']['technicalSourceFactId'] for fact in promoted['profile']['facts']) == sorted(source_fact_ids)
assert call(promotion_path, 'POST', promotion_body, customer) == promoted
call(promotion_path, 'POST', {**promotion_body, 'sourceFactIds': source_fact_ids[:1]}, customer, status=409)
call('/contracts/cid-031/v1', 'POST', envelope(customer, 'NormalizeSourceFacts', {
    'financialProfileId': 'forged-profile',
    'customerId': 'reference-customer',
    'processingId': processing['processing']['processingId'],
    'facts': processing['facts'],
    'normalizationVersion': 'forged-browser',
    'requestedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
}, key='forged-browser-normalization'), customer, status=404)
financial_audit_count = '0'
for _ in range(20):
    financial_audit_count = sql('uat_audit_t001', "SELECT count(*) FROM audit.evidence WHERE source_contract_id IN ('CID-034','CID-035') AND source_event_id LIKE 'evt-financial-%';")
    if financial_audit_count == '2':
        break
    time.sleep(.25)
assert financial_audit_count == '2', financial_audit_count

# T1-07 reads the exact trusted fact, revision history and Evidence source through owner boundaries.
income_fact = next(fact for fact in promoted['profile']['facts'] if fact['factType'] == 'INCOME')
fact_detail_path = '/product-api/v1/financial-profile/facts/' + income_fact['financialFactId']
call(fact_detail_path, status=401)
call(fact_detail_path, session=owner, status=403)
call(fact_detail_path, session=second_customer, status=404)
fact_detail = call(fact_detail_path, session=customer)
assert fact_detail['current']['financialFactId'] == income_fact['financialFactId']
assert fact_detail['current']['revision'] == 1 and fact_detail['current']['value'] == 125000
assert fact_detail['current']['source']['sourceName'] == 'customer-statement.txt'
assert fact_detail['current']['source']['documentVersion'] == product_receipt['documentVersionId']
assert fact_detail['current']['source']['technicalProvenanceId']
assert len(fact_detail['history']) == 1
assert fact_detail['history'][0] == fact_detail['current']

source_detail_path = '/product-api/v1/evidence/source/' + product_receipt['documentVersionId']
call(source_detail_path, status=401)
call(source_detail_path, session=owner, status=403)
call(source_detail_path, session=second_customer, status=404)
source_detail = call(source_detail_path, session=customer)
assert source_detail['documentId'] == product_receipt['documentId']
assert source_detail['documentVersionId'] == product_receipt['documentVersionId']
assert source_detail['originalFileName'] == 'customer-statement.txt'
assert source_detail['version'] == 1

# T1-10 generates the current customer's basic summary from authoritative Financial Profile facts.
report_path = '/product-api/v1/reports'
report_operation = 'e' * 32
report_body = {'operationId': report_operation}
call(report_path, 'POST', report_body, status=401)
call(report_path, 'POST', report_body, owner, status=403)
scheduled_report = call(report_path, 'POST', report_body, customer, status=202)
assert scheduled_report['jobId'] == 'job-report-' + report_operation
assert scheduled_report['state'] == 'Scheduled'
report_job_path = report_path + '/jobs/' + scheduled_report['jobId']
call(report_job_path, session=owner, status=403)
for _ in range(40):
    report_job = call(report_job_path, session=customer)
    if report_job['state'] == 'Completed':
        break
    assert report_job['state'] in ('Scheduled', 'Running')
    time.sleep(.25)
assert report_job['state'] == 'Completed', report_job
assert report_job['reportId'] == scheduled_report['reportId']
basic_report = call(report_path + '/' + report_job['reportId'], session=customer)
assert basic_report['customerId'] == 'reference-customer'
assert basic_report['state'] == 'GENERATED'
assert len(basic_report['items']) == 2
assert sorted(item['label'] for item in basic_report['items']) == ['Employment income', 'Housing']
assert all(item['source']['sourceType'] == 'FinancialFact' for item in basic_report['items'])
assert sorted(item['source']['sourceId'] for item in basic_report['items']) == sorted(
    fact['financialFactId'] for fact in promoted['profile']['facts'])
assert all(item['source']['evidenceReferenceId'] for item in basic_report['items'])
assert all(item['source']['financialProvenanceReferenceId'] for item in basic_report['items'])
assert basic_report['calculationLineageReferences'] == []
assert basic_report['aiResponseTraceReference'] is None
assert 'Savings ratio' not in basic_report['export']['content']
assert hashlib.sha256(basic_report['export']['content'].encode()).hexdigest().lower() == basic_report['export']['sha256'].lower()
replayed_report = call(report_path, 'POST', report_body, customer, status=202)
assert replayed_report['jobId'] == scheduled_report['jobId']
assert replayed_report['reportId'] == scheduled_report['reportId']
report_read_path = report_path + '/' + basic_report['reportId']
call(report_read_path, session=owner, status=403)
call(report_read_path, session=second_customer, status=404)
assert call(report_read_path, session=customer) == basic_report

# T1-11 searches only the current customer's Documents and trusted Financial information.
search_path = '/product-api/v1/search'
call(search_path, 'POST', {'query': 'customer', 'scope': 'all'}, status=401)
call(search_path, 'POST', {'query': 'customer', 'scope': 'all'}, owner, status=403)
document_search = call(search_path, 'POST', {'query': 'customer-statement', 'scope': 'documents'}, customer)
assert document_search['matchMode'] == 'Lexical'
assert len(document_search['items']) == 1
assert document_search['items'][0]['resultType'] == 'Document'
assert document_search['items'][0]['source']['sourceObjectId'] == product_receipt['documentVersionId']
assert document_search['items'][0]['source']['sourceReferenceId'] == product_receipt['evidenceId']
financial_search = call(search_path, 'POST', {'query': 'Employment', 'scope': 'financial'}, customer)
assert financial_search['matchMode'] == 'Lexical'
assert len(financial_search['items']) == 1
assert financial_search['items'][0]['resultType'] == 'Financial'
assert financial_search['items'][0]['source']['sourceObjectId'] == income_fact['financialFactId']
assert financial_search['items'][0]['source']['provenanceReferenceId'] == income_fact['source']['technicalProvenanceId']
assert financial_search['items'][0]['source']['calculationLineageReferenceId'] is None
assert call(search_path, 'POST', {'query': 'customer-statement', 'scope': 'documents'}, second_customer)['items'] == []
call('/contracts/cid-043/v1', 'POST', envelope(customer, 'SearchFinancialData', {
    'customerId': 'reference-customer',
    'query': 'Employment',
    'matchMode': 'Semantic',
    'limit': 20,
}), customer, status=422)

# Setup is tenant/admin bound and depends on the Access Management owner's v2.12 receipt.
assert sql('uat_am_t001', "SELECT schema_version::text || '|' || default_access_pack_version FROM am.tenant_identity WHERE singleton;") == '8|2.12'
assert sql('uat_am_t001', "SELECT count(*) FROM am.default_access_pack_history WHERE pack_version='2.12' AND pack_identity='monergy-default-access-pack/2.12';") == '1'
pack_status = admin('default-access-pack')
assert pack_status['installedVersion'] == '2.12'
assert pack_status['installedIdentity'] == 'monergy-default-access-pack/2.12'
assert pack_status['policyVersion'] == revision()

call('/uat-api/v1/setup', status=401)
call('/uat-api/v1/setup', session=customer, status=403)
call('/uat-api/v1/setup/activate', 'POST', {}, owner, status=409)
state = call('/uat-api/v1/setup', session=other_admin)
assert state['state'] == 'ReadyForAdmin' and state['receiptReference'] is None
assert state['accessPack']['ready'] is True
assert state['accessPack']['installedVersion'] == '2.12'
assert state['accessPack']['installedIdentity'] == 'monergy-default-access-pack/2.12'
assert state['accessPack']['policyVersion'] == state['policyVersion']
submission = {'requestId': 'ci-setup-T002', 'expectedPolicyVersion': state['policyVersion'], 'organizationReviewed': True, 'accessReviewed': True}
call('/uat-api/v1/setup', 'POST', {**submission, 'expectedPolicyVersion': state['policyVersion'] + 1}, other_admin, status=409)
call('/uat-api/v1/setup', 'POST', {**submission, 'accessReviewed': False}, other_admin, status=409)
completed = call('/uat-api/v1/setup', 'POST', submission, other_admin)
assert completed['state'] == 'Active'
assert call('/uat-api/v1/setup', 'POST', submission, other_admin)['receiptReference'] == completed['receiptReference']
call('/uat-api/v1/setup', 'POST', {**submission, 'requestId': 'conflicting-setup'}, other_admin, status=409)
assert call('/uat-api/v1/setup', session=owner)['state'] == 'ReadyForAdmin'  # Browser completes T001.

# Self-ownership is authoritative, not inferred from names or tenant membership.
assert evaluate(customer)['accessBasis'] == 'Self'
assert evaluate(customer, customer='C001')['outcome'] == 'Deny'
assert evaluate(owner)['outcome'] == 'Deny'
assert evaluate(advisor)['reasonCode'] == 'CustomerRelationshipRequired'
assert call('/access-api/v1/authorization/customer-evaluations', 'POST', {'capabilityId': 'search.query.execute', 'customerId': 'reference-customer', 'purpose': 'marketing'}, advisor)['outcome'] == 'Deny'
assignment = admin('customer-relationships', 'POST', {'expectedPolicyVersion': revision(), 'actorId': 'A300', 'customerId': 'reference-customer'})
evaluate(advisor, status=401)
advisor = login('A300')
assert evaluate(advisor)['reasonCode'] == 'ResourceScopeNotGranted'
capabilities = call('/access-api/v1/capabilities', session=owner)['capabilities']
for capability in ('financial-profile.profile.read', 'evidence.document.read'):
    resource_type = next(row['resourceType'] for row in capabilities if row['capabilityId'] == capability)
    admin('resource-grants', 'POST', {'expectedPolicyVersion': revision(), 'actorId': 'A300',
          'capabilityId': capability, 'resourceType': resource_type, 'resourceId': 'reference-customer'})
advisor = login('A300')
assert evaluate(advisor)['reasonCode'] == 'ConsentRequired'
admin('customer-relationships', 'POST', {'expectedPolicyVersion': revision(), 'actorId': 'A100', 'customerId': 'reference-customer'}, status=409)
admin('customer-relationships', 'POST', {'expectedPolicyVersion': revision(), 'actorId': 'A300', 'customerId': 'other-customer'}, status=404)

# Tenant Admin cannot supply Consent on behalf of the customer.
consent_path = '/consent-api/local/v1/consents/customers/reference-customer/grants'
consent_list_path = '/consent-api/local/v1/consents/customers/reference-customer'
assert call(consent_list_path, session=customer)['items'] == []
request = grant(customer, 'ci-consent-1')
call(consent_path, 'POST', request, owner, status=403)
# A missing durable audit/outbox write must roll back the entire owner mutation.
before_consent = consent_version(customer)
sql('uat_consent_t001', 'REVOKE INSERT ON consent.outbox FROM uat_consent_t001_runtime;')
try:
    call(consent_path, 'POST', request, customer, status=503)
finally:
    sql('uat_consent_t001', 'GRANT INSERT ON consent.outbox TO uat_consent_t001_runtime;')
assert consent_version(customer) == before_consent
assert sql('uat_consent_t001', 'SELECT (SELECT count(*) FROM consent.grants)+(SELECT count(*) FROM consent.receipts)+(SELECT count(*) FROM consent.audit)+(SELECT count(*) FROM consent.outbox);') == '0'
receipt = call(consent_path, 'POST', request, customer)
listed = call(consent_list_path, session=customer)
assert listed['version'] == receipt['version'] and len(listed['items']) == 1
listed_grant = listed['items'][0]
assert listed_grant['id'] == receipt['id'] and listed_grant['actorId'] == request['actorId']
assert listed_grant['customerId'] == request['customerId'] and listed_grant['purpose'] == request['purpose']
assert listed_grant['capabilityIds'] == sorted(request['capabilityIds']) and listed_grant['revokedAt'] is None
assert datetime.datetime.fromisoformat(listed_grant['expiresAt']) == datetime.datetime.fromisoformat(request['expiresAt'])
assert call(consent_path, 'POST', request, customer) == receipt
call(consent_path, 'POST', {**request, 'capabilityIds': ['search.query.execute']}, customer, status=409)
assert evaluate(advisor)['accessBasis'] == 'Advisor'
assert evaluate(advisor, 'financial-profile.profile.update')['outcome'] == 'Deny'

# Use the current advisor-specific ingress, not the self-owned raw contract route.
advisor_profile_path = '/product-api/v1/advisor/customers/reference-customer/financial-profile'
advisor_profile = call(advisor_profile_path, session=advisor)
assert advisor_profile['revision'] == promoted['profile']['revision']
assert sorted(fact['financialFactId'] for fact in advisor_profile['facts']) == sorted(fact['financialFactId'] for fact in promoted['profile']['facts'])
call('/product-api/v1/advisor/customers/C001/financial-profile', session=advisor, status=403)
call(advisor_profile_path, session=owner, status=403)
# Actual customer document, search and report checks already ran above. Ensure
# a valid advisor Consent does not open the alternate self-owned contract path.
metadata = {'documentId': product_receipt['documentId'], 'customerId': 'reference-customer'}
search = {'customerId': 'reference-customer', 'query': 'income', 'matchMode': 'Lexical', 'limit': 20}
for cid, name, payload in (
    ('021', 'GetEvidenceMetadata', metadata),
    ('022', 'GetEvidenceReference', {'documentVersionId': product_receipt['documentVersionId'], 'customerId': 'reference-customer'}),
    ('042', 'SearchDocuments', search),
    ('051', 'GenerateReport', {'customerId': 'reference-customer'}),
    ('052', 'GetReport', {'customerId': 'reference-customer', 'reportId': basic_report['reportId']}),
):
    call('/contracts/cid-' + cid + '/v1', 'POST', envelope(advisor, name, payload), advisor, status=403)

# Revoke without AM delivery, then prove expiry, ownership change and dependency outage fail closed.
compose('stop', 'delivery-t001')
revocation = {'requestId': 'ci-revoke-1', 'expectedVersion': consent_version(customer)}
revoked = call(consent_path + '/' + receipt['id'], 'DELETE', revocation, customer)
listed = call(consent_list_path, session=customer)
assert listed['version'] == revoked['version']
assert next(item for item in listed['items'] if item['id'] == receipt['id'])['revokedAt'] is not None
assert call(consent_path + '/' + receipt['id'], 'DELETE', revocation, customer) == revoked
assert evaluate(advisor)['outcome'] == 'Deny'
call(advisor_profile_path, session=advisor, status=403)
call('/contracts/cid-021/v1', 'POST', envelope(advisor, 'GetEvidenceMetadata', metadata), advisor, status=403)
request = grant(customer, 'ci-consent-expiry')
receipt = call(consent_path, 'POST', request, customer)
sql('uat_consent_t001', "UPDATE consent.grants SET granted_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '1 day' WHERE revoked_at IS NULL;")
assert evaluate(advisor)['outcome'] == 'Deny'
call(consent_path + '/' + receipt['id'], 'DELETE', {'requestId': 'ci-revoke-expired', 'expectedVersion': consent_version(customer)}, customer)
receipt = call(consent_path, 'POST', grant(customer, 'ci-consent-owner-change'), customer)
sql('uat_customer_identity_t001', "UPDATE customer_identity.customers SET version=version+1 WHERE customer_id='reference-customer';")
assert evaluate(advisor)['outcome'] == 'Deny'
call(consent_path + '/' + receipt['id'], 'DELETE', {'requestId': 'ci-revoke-owner-change', 'expectedVersion': consent_version(customer)}, customer)
receipt = call(consent_path, 'POST', grant(customer, 'ci-consent-current'), customer)
compose('stop', 'consent')
evaluate(advisor, status=503)
call(advisor_profile_path, session=advisor, status=503)
compose('start', 'consent')
ready()
assert evaluate(advisor)['outcome'] == 'Allow'
assert call(advisor_profile_path, session=advisor)['revision'] == promoted['profile']['revision']
version = revision()
admin('customer-relationships/' + assignment['id'], 'DELETE', {'expectedPolicyVersion': version})
admin('customer-relationships/' + assignment['id'], 'DELETE', {'expectedPolicyVersion': version}, status=409)
evaluate(advisor, status=401)
advisor = login('A300')
assert evaluate(advisor)['reasonCode'] == 'CustomerRelationshipRequired'
assignment = admin('customer-relationships', 'POST', {'expectedPolicyVersion': revision(), 'actorId': 'A300', 'customerId': 'reference-customer'})
member('A300', None)
assert not admin('customer-relationships')['items']
member('A300', advisor_role)
advisor = login('A300')
assert evaluate(advisor)['reasonCode'] == 'CapabilityNotGranted'
# Re-approve the exact bounded request for the subsequent real browser assignment.
advisor = approve_advisor(advisor, '3' * 32, '4' * 32)
assert evaluate(advisor)['reasonCode'] == 'CustomerRelationshipRequired'
compose('start', 'delivery-t001')
# Recreate the shared network namespace together, retaining named data volumes.
compose('down')
compose('up', '-d', '--no-build')
ready()
assert call('/uat-api/v1/setup', session=other_admin)['receiptReference'] == completed['receiptReference']
assert consent_version(customer) >= 7
assert sql('uat_consent_t001', 'SELECT (SELECT count(*) FROM consent.audit)=(SELECT count(*) FROM consent.outbox);') == 't'
assert sql('uat_consent_t001', "SELECT NOT has_table_privilege('uat_consent_t001_runtime','consent.audit','UPDATE,DELETE,TRUNCATE') AND NOT has_column_privilege('uat_consent_t001_runtime','consent.grants','expires_at','UPDATE');") == 't'
assert sql('uat_customer_identity_t001', "SELECT has_table_privilege('uat_customer_identity_t001_runtime','customer_identity.customers','INSERT') AND NOT has_table_privilege('uat_customer_identity_t001_runtime','customer_identity.customers','UPDATE,DELETE,TRUNCATE');") == 't'
assert sql('uat_application_case_t001', "SELECT has_table_privilege('uat_application_case_t001_runtime','application_case.assistance_case_events','INSERT') AND NOT has_table_privilege('uat_application_case_t001_runtime','application_case.assistance_case_events','UPDATE,DELETE,TRUNCATE') AND NOT has_column_privilege('uat_application_case_t001_runtime','application_case.assistance_cases','customer_id','UPDATE');") == 't'

summary = {'checks': checks, 'scope': 'LOCAL/UAT onboarding', 'productionAccepted': False,
           'validated': ['owner-confirmed Default Access Pack 2.12 and setup review/replay', 'server-resolved customer product entry', 'idempotent customer document intake', 'customer-scoped document library, exact version history and source details', 'authorized durable document processing and extracted-information review', 'explicit reviewed Income/Expense promotion to Financial Profile with source history and canonical Financial Audit delivery', 'Financial Passport exact fact/source-history drill-down and exact authorized source-document projection', 'customer-bound basic Financial Summary and exact export from authoritative Financial Profile facts', 'customer-authorized lexical search across current Documents and trusted Financial information', 'recoverable Customer document-processing activity, completed result drill-down and resumable reviewed Financial promotion from durable Job Management', 'canonical Job Audit delivery',
                         'verified customer self-access', 'advisor relationship and Consent', 'document/report owner tampering',
                         'Consent atomic rollback', 'Consent expiry and revocation', 'owner version invalidation', 'owner outage', 'role-change cleanup', 'durable receipts and owner audit',
                         'durable Customer to DSA assistance case and restart recovery'],
           'limitations': ['Business data uses owner reference adapters.', 'The processor accepts structured LOCAL/UAT text and does not claim OCR or production AI.', 'Only customer-reviewed Income/Expense source facts are promoted; OCR/production AI and additional financial fact types remain out of scope.', 'Consent outbox delivery is not claimed.']}
(root / '.artifacts/onboarding-acceptance.json').write_text(json.dumps(summary, indent=2) + '\n')
print('Local onboarding owner/process acceptance passed:', checks, 'checks.')
