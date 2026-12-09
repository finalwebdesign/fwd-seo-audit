<?php
if (!defined('ABSPATH')) {
    exit;
}

/** Talks to the audit service. The API key never reaches the browser. */
class FWD_SEO_Audit_Api_Client
{
    public static function request($method, $path, $body = null, $session = null)
    {
        $base = FWD_SEO_Audit_Settings::get('service_url');
        $key = FWD_SEO_Audit_Settings::get('api_key');
        if (!$base || !$key) {
            return new WP_Error('fwd_not_configured', 'The audit tool is not set up yet.');
        }
        $args = [
            'method' => $method,
            'timeout' => 15,
            'headers' => ['X-API-Key' => $key, 'Content-Type' => 'application/json'],
        ];
        if ($session) {
            $args['headers']['X-Account-Session'] = $session;
        }
        if ($body !== null) {
            $args['body'] = wp_json_encode($body);
        }
        $res = wp_remote_request($base . $path, $args);
        if (is_wp_error($res)) {
            return $res;
        }
        $code = wp_remote_retrieve_response_code($res);
        $data = json_decode(wp_remote_retrieve_body($res), true);
        if ($code >= 400) {
            return new WP_Error('fwd_api', $data['error'] ?? 'The audit service returned an error.', ['status' => $code, 'needs' => $data['needs'] ?? null]);
        }
        return $data;
    }

    public static function start_audit($url, $email, $ip, $turnstile)
    {
        return self::request('POST', '/v1/audits', [
            'url' => $url,
            'email' => $email,
            'ip' => $ip,
            'turnstileToken' => $turnstile,
        ]);
    }

    public static function get_audit($id)
    {
        return self::request('GET', '/v1/audits/' . rawurlencode($id));
    }

    public static function health()
    {
        $base = FWD_SEO_Audit_Settings::get('service_url');
        $res = wp_remote_get($base . '/health', ['timeout' => 5]);
        if (is_wp_error($res)) {
            return $res;
        }
        return wp_remote_retrieve_response_code($res) === 200 ? true : new WP_Error('fwd_health', 'Unexpected response');
    }
}
