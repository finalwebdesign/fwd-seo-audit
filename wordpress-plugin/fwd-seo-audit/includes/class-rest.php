<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Public REST endpoints the audit form calls. No nonce on purpose: the page is cached by
 * WP Rocket, so nonces would go stale. Abuse is limited by Turnstile and the service's limits.
 */
class FWD_SEO_Audit_Rest
{
    const NS = 'fwd-seo-audit/v1';

    public static function init()
    {
        add_action('rest_api_init', function () {
            register_rest_route(self::NS, '/audits', [
                'methods' => 'POST',
                'callback' => [__CLASS__, 'start'],
                'permission_callback' => '__return_true',
                'args' => [
                    'url' => ['required' => true, 'type' => 'string'],
                    'email' => ['required' => true, 'type' => 'string'],
                    'turnstile' => ['type' => 'string'],
                    'page' => ['type' => 'string'],
                ],
            ]);
            register_rest_route(self::NS, '/audits/(?P<id>[0-9a-f-]{36})', [
                'methods' => 'GET',
                'callback' => [__CLASS__, 'get'],
                'permission_callback' => '__return_true',
            ]);
        });
    }

    private static function client_ip()
    {
        // Behind Cloudflare the visitor's address is in CF-Connecting-IP.
        $ip = $_SERVER['HTTP_CF_CONNECTING_IP'] ?? ($_SERVER['REMOTE_ADDR'] ?? '');
        return filter_var($ip, FILTER_VALIDATE_IP) ? $ip : '';
    }

    public static function start(WP_REST_Request $req)
    {
        $email = sanitize_email($req['email']);
        if (!is_email($email)) {
            return new WP_Error('fwd_email', 'Enter a valid email address.', ['status' => 400]);
        }
        $res = FWD_SEO_Audit_Api_Client::start_audit(
            sanitize_text_field($req['url']),
            $email,
            self::client_ip(),
            sanitize_text_field((string) $req['turnstile'])
        );
        if (is_wp_error($res)) {
            $data = $res->get_error_data();
            return new WP_Error($res->get_error_code(), $res->get_error_message(), ['status' => $data['status'] ?? 502]);
        }
        $page = esc_url_raw((string) $req['page']);
        if (!$page || wp_parse_url($page, PHP_URL_HOST) !== wp_parse_url(home_url(), PHP_URL_HOST)) {
            $page = home_url('/');
        }
        $report_url = add_query_arg('audit', $res['id'], remove_query_arg('audit', $page));
        FWD_SEO_Audit_Leads::add($res['id'], $res['site'], $email, $report_url);
        do_action('fwd_seo_audit_lead', $email, $res['site'], $res['id']);
        return ['id' => $res['id'], 'site' => $res['site'], 'status' => $res['status'], 'reportUrl' => $report_url];
    }

    public static function get(WP_REST_Request $req)
    {
        $res = FWD_SEO_Audit_Api_Client::get_audit($req['id']);
        if (is_wp_error($res)) {
            $data = $res->get_error_data();
            return new WP_Error($res->get_error_code(), $res->get_error_message(), ['status' => $data['status'] ?? 502]);
        }
        if (($res['status'] ?? '') === 'done') {
            FWD_SEO_Audit_Leads::complete($res);
            // Visitors only need the report, not crawl internals.
            unset($res['result']['pages']);
        }
        $response = rest_ensure_response($res);
        $response->header('Cache-Control', 'no-store');
        return $response;
    }
}
