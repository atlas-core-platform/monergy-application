"""Destructive acceptance checks for an explicitly disposable CI UAT profile only.
Never run against the operator's retained default profile. No credentials in evidence.
"""
import json
import os
import pathlib
import subprocess
import time
import urllib.error
import urllib.request
import urllib.parse

root = pathlib.Path(__file__).resolve().parents[2]
folder = root / '.artifacts/uat/ci'
profile = json.loads((folder / 'profile.json').read_text())
assert os.environ.get('MONERGY_UAT_DISPOSABLE') == profile['instanceId'], 'Explicit disposable instance authorization required'
base = 'http://127.0.0.1:' + str(profile['port'])
compose_command = ['docker', 'compose', '--env-file', str(folder / 'compose.env'),
                   '-f', str(root / 'build/uat/compose.yml'), '--project-name',
                   'monergy-uat-' + profile['instanceId'][:8]]
if profile.get('onboarding') is True:
    compose_command += ['--profile', 'document-security', '--profile', 'onboarding']
checks = 0

def call(path, method='GET', body=None, session=None, platform_session=None, headers=None, status=200, entry=None):
    global checks
    fields = {'Content-Type': 'application/json', **(headers or {})}
    if session:
        fields.update({'X-Monergy-Tenant': session['tenantId'], 'X-Monergy-Session': session['authenticationContextId']})
    if platform_session:
        fields.update({'X-Monergy-Platform-Session': platform_session['session']})
    # Use loopback transport but the same trusted hostname as the browser.
    if entry is None:
        entry = ('127.0.0.1' if path.startswith('/health/') else
                 'platform.localhost' if platform_session or (path.startswith('/platform-api/') and not session) else
                 (session['tenantId'] if session else 'T001').lower() + '.localhost')
    fields['Host'] = entry + ':' + str(profile['port'])
    request = urllib.request.Request(base + path, method=method, headers=fields,
        data=None if body is None else json.dumps(body).encode())
    try:
        response = urllib.request.urlopen(request, timeout=15)
    except urllib.error.HTTPError as error:
        response = error
    assert response.status == status, (path, response.status, status)
    checks += 1
    raw = response.read()
    return json.loads(raw) if raw and response.headers.get('Content-Type', '').startswith('application/json') else None

def login(tenant='T001', actor='A900'):
    identity = next(item for item in profile['identities'] if item['tenantId'] == tenant and item['actorId'] == actor)
    return call('/identity-api/local/v1/tenant-sessions', 'POST', {'tenantId': tenant}, headers={'X-Monergy-Reference-Authentication': identity['token']}, entry=tenant.lower() + '.localhost')

def admin(path, method='GET', body=None, session=None, status=200):
    return call('/access-api/v1/administration/' + path, method, body, session or owner, status=status)

def revision():
    return admin('context')['policyVersion']

def compose(*args):
    subprocess.run(compose_command + list(args), check=True, timeout=180, stdout=subprocess.DEVNULL)

def ready():
    for _ in range(90):
        try:
            call('/health/ready')
            return
        except (AssertionError, urllib.error.URLError, TimeoutError):
            time.sleep(1)
    raise AssertionError('UAT readiness timed out')

def contract(session, customer='reference-customer', forged_actor=None):
    return {'contractName':'SearchDocuments','contractVersion':'1.0.0','requestId':'uat-search','correlationId':'uat-search',
        'causationId':None,'idempotencyKey':None,
        'security':{'actor':{'actorId':forged_actor or session['actorId'],'actorType':'HUMAN','authenticatedAt':'2026-10-08T00:00:00Z','authenticationContextId':session['authenticationContextId']},
                    'workload':{'workloadId':'search-retrieval','workloadIdentityId':'reference-workload'},
                    'access':{'purpose':'REFERENCE_SEARCH','consentReferenceId':None,'authorizationContextId':'reference-authorization','customerId':customer}},
        'payload':{'customerId':customer,'query':'income','matchMode':'Lexical','limit':20}}

ready()
# Direct links and browser reloads must receive the shell without broadening API routing.
for path in ('/access', '/access/users', '/access/users/history', '/access/roles',
             '/access/permissions', '/access/groups', '/access/resources',
             '/access/activity', '/access/sessions'):
    with urllib.request.urlopen(urllib.request.Request(base + path, headers={'Host': 't001.localhost:' + str(profile['port'])}), timeout=15) as response:
        assert response.status == 200 and response.headers.get('Content-Type', '').startswith('text/html'), path
        assert b'id="root"' in response.read(), path
        checks += 1
for path in ('/operations', '/platform'):
    with urllib.request.urlopen(urllib.request.Request(base + path, headers={'Host': 'platform.localhost:' + str(profile['port'])}), timeout=15) as response:
        assert response.status == 200 and response.headers.get('Content-Type', '').startswith('text/html'), path
        assert b'id="root"' in response.read(), path
        checks += 1
    call(path, entry='t001.localhost', status=404)
call('/access', entry='platform.localhost', status=404)
call('/access', entry='127.0.0.1', status=404)
call('/access', entry='unregistered.localhost', status=404)
for path in ('/access/not-a-page', '/operations/internal'):
    call(path, status=404)
owner = login()
other = login('T002')
assert admin('context')['actorId'] == 'A900'
directory_path = '/uat-api/v1/resource-directory/customer'
call(directory_path, status=401)
directory = call(directory_path, session=owner)
assert directory['resourceType'] == 'customer'
assert {item['resourceId'] for item in directory['items']} == {'reference-customer', 'C001'}
assert all(item['displayName'] and item['displayName'] != item['resourceId'] for item in directory['items'])
assert {item['resourceId'] for item in call(directory_path, session=other)['items']} == {'other-customer', 'C002'}
call(directory_path, session={**owner, 'tenantId': 'T002'}, status=401)
assert call('/entry-api/local/v1/context', headers={'X-Monergy-Tenant': 'T002'}, entry='t001.localhost')['tenantId'] == 'T001'
call('/uat-api/v1/resource-directory/document', session=owner, status=422)
call('/platform-api/local/v1/topology', status=401)
call('/platform-api/local/v1/topology', session=owner, status=404)
call('/platform-api/local/v1/topology', session=owner, entry='platform.localhost', status=403)
platform_email = 'a950.platform@example.test'
platform_password = os.environ['MONERGY_UAT_PLATFORM_PASSWORD']
assert len(platform_password) >= 15
assert call('/platform-api/local/v1/credentials')['activated'] is False
issued = call('/platform-api/local/v1/credentials/tester/welcome-link', 'POST', {'email': platform_email},
              headers={'X-Monergy-Platform-Tester': profile['platformAuthority']['token']})
ticket = urllib.parse.parse_qs(urllib.parse.urlsplit(issued['welcomePath']).query)['ticket'][0]
activation = {'ticket': ticket, 'password': platform_password}
call('/platform-api/local/v1/credentials/activation/confirm', 'POST', activation, status=204)
call('/platform-api/local/v1/credentials/activation/confirm', 'POST', activation, status=401)
platform = call('/platform-api/local/v1/sessions', 'POST', {'email': platform_email, 'password': platform_password})
platform_context = call('/platform-api/local/v1/context', platform_session=platform)
assert platform_context['actorId'] == 'A950' and platform_context['tenantAccess'] is False
assert platform_context['customerDataAccess'] is False and platform_context['breakGlassAvailable'] is False
services = call('/platform-api/local/v1/topology', platform_session=platform)['services']
assert len(services) == 14 and all(item['available'] for item in services)
if profile.get('onboarding'):
    assert next(item for item in services if item['id'] == 'consent')['implementation'] == 'Durable local customer Consent, expiry and revocation'
assert call('/platform-api/local/v1/readiness', platform_session=platform)['productionAccepted'] is False
call(directory_path, platform_session=platform, entry='platform.localhost', status=404)
call('/platform-api/local/v1/sessions/current', 'DELETE', platform_session=platform, status=204)
call('/platform-api/local/v1/context', platform_session=platform, status=401)
call('/internal/v1/tenant-sessions/validate', 'POST', {}, status=404)
call('/reference/events/audit', 'POST', {}, status=404)
call('/access-api/v1/administration/context', session={**owner, 'tenantId':'T002'}, status=401)
call('/access-api/v1/administration/context', session=owner, headers={'Origin':'https://untrusted.example'}, status=403)
for actor in ('A100','A300'):
    if not any(row.get('actorId') == actor for row in admin('members')['items']):
        admin('members','POST',{'expectedPolicyVersion':revision(),'actorId':actor})
no_role = login(actor='A300')
call(directory_path, session=no_role, status=403)
for path in ('/identity-api/local/v1/administration/sessions','/audit-api/local/v1/administration/access-events'):
    call(path, session=no_role, status=403)
call('/platform-api/local/v1/topology', session=no_role, status=404)
# Restore the original customer membership after the destructive denial proof.
original_member = next(row for row in admin('members')['items'] if row['actorId'] == 'A100')
catalog = call('/access-api/v1/capabilities', session=owner)['capabilities']
permission = admin('permissions','POST',{'expectedPolicyVersion':revision(),'code':'uat-all-boundaries','label':'Disposable UAT capabilities',
                  'grants':[{'capabilityId':item['capabilityId'],'scope':'Tenant'} for item in catalog]})
role = admin('roles','POST',{'expectedPolicyVersion':revision(),'code':'uat-boundary-tester','label':'Disposable UAT tester','permissionIds':[permission['id']]})
admin('members/A100','PUT',{'expectedPolicyVersion':revision(),'businessRoleId':role['id'],'active':True,'tenantAdmin':False})
analyst = login(actor='A100')
for service in services:
    if service['id'] == 'access-management':
        evaluation = {'capabilityId':'search.query.execute','resourceType':None,'resourceId':None}
        assert call('/access-api/v1/authorization/evaluations','POST',evaluation,analyst)['outcome'] == 'Allow'
        assert call('/access-api/v1/authorization/evaluations','POST',evaluation,owner)['outcome'] == 'Deny'
        continue
    prefix = 'search' if service['id'] == 'search-retrieval' else service['id']
    cap = next(item for item in catalog if item['service'] == prefix)
    body = {'capabilityId':cap['capabilityId'],'resourceType':cap['resourceType'],'resourceId':'uat-resource' if cap['resourceType'] else None}
    path = '/uat-api/v1/services/'+service['id']+'/access-check'
    call(path,'POST',body,status=401)
    allowed = call(path,'POST',body,analyst)
    assert allowed['decision']['outcome'] == 'Allow' and allowed['operationExecuted'] is False
    assert call(path,'POST',body,owner,status=403)['decision']['outcome'] == 'Deny'
    call(path,'POST',body,{**analyst,'tenantId':'T002'},status=401)
# Actual owner contract, not just a boundary probe; forged actor and customer must fail before owner execution.
call('/contracts/cid-042/v1','POST',contract(analyst),analyst)
call('/contracts/cid-042/v1','POST',contract(analyst,forged_actor='A900'),analyst,status=403)
call('/contracts/cid-042/v1','POST',contract(analyst,customer='other-customer'),analyst,status=403)
call('/contracts/cid-042/v1','POST',contract(analyst),owner,status=403)
# Explicit revocation is immediate, even with event delivery stopped.
compose('stop','delivery-t001')
version=revision()
admin('members/A100/revoke-sessions','POST',{'expectedPolicyVersion':version})
admin('members/A100/revoke-sessions','POST',{'expectedPolicyVersion':version},status=409)
call('/contracts/cid-042/v1','POST',contract(analyst),analyst,status=401)
compose('start','delivery-t001')
analyst=login(actor='A100')
assert admin('context',session=other)['tenantId']=='T002'
# Restart actual owners and dispatchers. Sessions, policy and audit must survive.
compose('restart','access-management','customer-identity','audit','delivery-t001','delivery-t002')
ready()
call('/contracts/cid-042/v1','POST',contract(analyst),analyst)
for _ in range(45):
    events=call('/audit-api/local/v1/administration/access-events',session=owner)['items']
    if any(item['event']['operation']=='member.sessions-revoked' for item in events): break
    time.sleep(1)
else: raise AssertionError('Revocation did not reach canonical Audit')
assert all(item['event']['tenantId']=='T001' for item in events)
assert all(item['event']['tenantId']=='T002' for item in call('/audit-api/local/v1/administration/access-events',session=other)['items'])
audit_page=call('/audit-api/local/v1/administration/audit-log',session=owner)
assert audit_page['tenantId']=='T001'
assert audit_page['coverage']==('Recorded product requests, responses and domain events. A request without a matching result is unresolved. '
                                'Older records may have Unrecorded identity fields. IP/device collection is disabled.')
assert all(item['tenantId']=='T001' for item in audit_page['items'])
sessions=call('/identity-api/local/v1/administration/sessions',session=owner)['items']
assert any(row['actorId']=='A100' and row['revoked'] for row in sessions)
assert all(len(row['sessionReference'])==64 and 'authenticationContextId' not in row for row in sessions)
# Live authority outage fails closed. Recovery does not require a new deployment.
compose('stop','access-management')
call('/identity-api/local/v1/administration/sessions',session=owner,status=503)
call('/contracts/cid-042/v1','POST',contract(analyst),analyst,status=503)
compose('start','access-management'); ready()
# Disable membership; the existing session and fresh authentication are both rejected.
admin('members/A100','PUT',{'expectedPolicyVersion':revision(),'businessRoleId':role['id'],'active':False,'tenantAdmin':False})
call('/contracts/cid-042/v1','POST',contract(analyst),analyst,status=401)
identity=next(item for item in profile['identities'] if item['tenantId']=='T001' and item['actorId']=='A100')
call('/identity-api/local/v1/tenant-sessions','POST',{'tenantId':'T001'},headers={'X-Monergy-Reference-Authentication':identity['token']},status=401)
admin('members/A100','PUT',{'expectedPolicyVersion':revision(),'businessRoleId':original_member['businessRoleId'],
                            'active':True,'tenantAdmin':False})
assert login(actor='A100')['actorId'] == 'A100'
# Keep the disposable administrator and original customer available for subsequent journeys.
# All selected local compositions reject Production before binding their service ports.
for service in services:
    result=subprocess.run(compose_command + ['run','--rm','--no-deps',
        '-e','ASPNETCORE_ENVIRONMENT=Production','-e','DOTNET_ENVIRONMENT=Production',
        '-e','Monergy__TenantBoundary__Enabled=true',service['id']],
        capture_output=True,timeout=30)
    assert result.returncode != 0, 'Local composition accepted Production: '+service['id']
    checks += 1
summary={'checks':checks,'services':13,'actualContract':'SearchDocuments','productionAccepted':False,
         'validated':['live authorization','tenant isolation','admin authority','scope checks','revocation','disablement','durable audit','product activity audit log','restart recovery','owner outage','gateway allowlist']}
(root/'.artifacts/uat-acceptance.json').write_text(json.dumps(summary,indent=2)+'\n')
print('Local UAT owner/process acceptance passed:',checks,'checks across 13 boundaries.')
