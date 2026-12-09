<?php
/**
 * WHMCS provisioning module for the Final Web Design SEO Audit subscriptions.
 *
 * Server setup (System Settings > Servers > Add New Server):
 *   Module: FWD SEO Audit
 *   Hostname: the audit service host, e.g. audit.finalwebdesign.com
 *   Password: the audit service API_KEY
 *   Secure: ticked (HTTPS)
 *
 * Product setup: Module Settings > FWD SEO Audit, choose the plan and the dashboard page URL.
 */

if (!defined('WHMCS')) {
    die('This file cannot be accessed directly');
}

function fwdseoaudit_MetaData()
{
    return [
        'DisplayName' => 'FWD SEO Audit',
        'APIVersion' => '1.1',
        'RequiresServer' => true,
        'ServiceSingleSignOnLabel' => 'Open SEO Dashboard',
    ];
}

function fwdseoaudit_ConfigOptions()
{
    return [
        'Plan' => [
            'Type' => 'dropdown',
            'Options' => ['pro' => 'Pro', 'business' => 'Business'],
            'Default' => 'pro',
            'Description' => 'Which SEO Audit plan this product sells',
        ],
        'Dashboard URL' => [
            'Type' => 'text',
            'Size' => '60',
            'Default' => 'https://finalwebdesign.com/seo-audit/dashboard/',
            'Description' => 'The WordPress page that has the [fwd_seo_dashboard] shortcode',
        ],
    ];
}

/** Calls the audit service. Returns [httpCode, decodedBody]. */
function fwdseoaudit_call(array $params, $method, $path, array $body = null)
{
    $host = trim($params['serverhostname'] ?: $params['serverip']);
    if (!preg_match('#^https?://#', $host)) {
        $host = ($params['serversecure'] ? 'https://' : 'http://') . $host;
    }
    $url = rtrim($host, '/') . $path;
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'X-API-Key: ' . $params['serverpassword']],
    ]);
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
    }
    $raw = curl_exec($ch);
    $err = curl_error($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $data = json_decode((string) $raw, true);
    logModuleCall('fwdseoaudit', $method . ' ' . $path, $body, $raw, $data, [$params['serverpassword']]);
    if ($err) {
        throw new Exception('Could not reach the audit service: ' . $err);
    }
    return [$code, is_array($data) ? $data : []];
}

function fwdseoaudit_externalId(array $params)
{
    return 'whmcs-' . $params['serviceid'];
}

/** Finds the audit account for this WHMCS service, or null. */
function fwdseoaudit_account(array $params)
{
    list($code, $data) = fwdseoaudit_call($params, 'GET', '/v1/accounts/by-external/' . rawurlencode(fwdseoaudit_externalId($params)));
    return $code === 200 ? $data : null;
}

function fwdseoaudit_setStatus(array $params, $status)
{
    try {
        $account = fwdseoaudit_account($params);
        if (!$account) {
            return $status === 'terminated' ? 'success' : 'No SEO Audit account exists for this service yet.';
        }
        list($code, $data) = fwdseoaudit_call($params, 'POST', '/v1/accounts/' . $account['id'] . '/status', ['status' => $status]);
        return $code === 200 ? 'success' : ($data['error'] ?? 'Audit service error ' . $code);
    } catch (Exception $e) {
        return $e->getMessage();
    }
}

function fwdseoaudit_TestConnection(array $params)
{
    try {
        list($code) = fwdseoaudit_call($params, 'GET', '/v1/accounts/by-external/connection-test');
        if ($code === 401) {
            return ['success' => false, 'error' => 'The API key (server password) was rejected.'];
        }
        return ['success' => in_array($code, [200, 404], true), 'error' => $code ? '' : 'No response'];
    } catch (Exception $e) {
        return ['success' => false, 'error' => $e->getMessage()];
    }
}

function fwdseoaudit_CreateAccount(array $params)
{
    try {
        $client = $params['clientsdetails'];
        list($code, $data) = fwdseoaudit_call($params, 'POST', '/v1/accounts', [
            'externalId' => fwdseoaudit_externalId($params),
            'email' => $client['email'],
            'name' => trim($client['companyname'] ?: ($client['firstname'] . ' ' . $client['lastname'])),
            'plan' => $params['configoption1'] ?: 'pro',
            'site' => $params['domain'] ?: null,
        ]);
        return $code === 201 ? 'success' : ($data['error'] ?? 'Audit service error ' . $code);
    } catch (Exception $e) {
        return $e->getMessage();
    }
}

function fwdseoaudit_SuspendAccount(array $params)
{
    return fwdseoaudit_setStatus($params, 'suspended');
}

function fwdseoaudit_UnsuspendAccount(array $params)
{
    return fwdseoaudit_setStatus($params, 'active');
}

function fwdseoaudit_TerminateAccount(array $params)
{
    return fwdseoaudit_setStatus($params, 'terminated');
}

function fwdseoaudit_ChangePackage(array $params)
{
    try {
        $account = fwdseoaudit_account($params);
        if (!$account) {
            return fwdseoaudit_CreateAccount($params);
        }
        list($code, $data) = fwdseoaudit_call($params, 'POST', '/v1/accounts/' . $account['id'] . '/plan', ['plan' => $params['configoption1']]);
        return $code === 200 ? 'success' : ($data['error'] ?? 'Audit service error ' . $code);
    } catch (Exception $e) {
        return $e->getMessage();
    }
}

/** "Open SEO Dashboard" button: one-time login link to the WordPress dashboard. */
function fwdseoaudit_ServiceSingleSignOn(array $params)
{
    try {
        $account = fwdseoaudit_account($params);
        if (!$account) {
            return ['success' => false, 'errorMsg' => 'Your SEO Audit account is still being set up.'];
        }
        list($code, $data) = fwdseoaudit_call($params, 'POST', '/v1/accounts/' . $account['id'] . '/login-token', []);
        if ($code !== 200) {
            return ['success' => false, 'errorMsg' => $data['error'] ?? 'Could not open the dashboard.'];
        }
        $dash = $params['configoption2'] ?: 'https://finalwebdesign.com/seo-audit/dashboard/';
        $sep = strpos($dash, '?') === false ? '?' : '&';
        return ['success' => true, 'redirectTo' => $dash . $sep . 'fwd_login=' . rawurlencode($data['token'])];
    } catch (Exception $e) {
        return ['success' => false, 'errorMsg' => $e->getMessage()];
    }
}

function fwdseoaudit_ClientArea(array $params)
{
    return [
        'templatefile' => 'clientarea',
        'vars' => [
            'planLabel' => $params['configoption1'] === 'business' ? 'Business' : 'Pro',
            'ssoUrl' => 'clientarea.php?action=productdetails&id=' . (int) $params['serviceid'] . '&dosinglesignon=1',
            'active' => $params['status'] === 'Active',
        ],
    ];
}
