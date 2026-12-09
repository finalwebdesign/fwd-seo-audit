<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Subscriber dashboard: [fwd_seo_dashboard].
 * Subscribers arrive from WHMCS with ?fwd_login=<one-time token>. We swap it for a 30-day
 * session token kept in an HttpOnly cookie, then proxy dashboard calls to the audit service.
 */
class FWD_SEO_Audit_Dashboard
{
    const COOKIE = 'fwd_seo_session';

    public static function init()
    {
        add_shortcode('fwd_seo_dashboard', [__CLASS__, 'render']);
        add_action('template_redirect', [__CLASS__, 'handle_login']);
        add_action('rest_api_init', [__CLASS__, 'routes']);
    }

    public static function handle_login()
    {
        if (empty($_GET['fwd_login'])) {
            return;
        }
        nocache_headers();
        $token = sanitize_text_field(wp_unslash($_GET['fwd_login']));
        $res = FWD_SEO_Audit_Api_Client::request('POST', '/v1/sessions', ['loginToken' => $token]);
        $clean = remove_query_arg(['fwd_login', 'fwd_error']);
        if (is_wp_error($res)) {
            wp_safe_redirect(add_query_arg('fwd_error', rawurlencode($res->get_error_message()), $clean));
            exit;
        }
        setcookie(self::COOKIE, $res['session'], [
            'expires' => time() + (int) $res['expiresIn'],
            'path' => '/',
            'secure' => is_ssl(),
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        wp_safe_redirect($clean);
        exit;
    }

    private static function session()
    {
        return isset($_COOKIE[self::COOKIE]) ? sanitize_text_field(wp_unslash($_COOKIE[self::COOKIE])) : '';
    }

    public static function routes()
    {
        $ns = FWD_SEO_Audit_Rest::NS;
        $proxy = function ($method, $pathBuilder) {
            return function (WP_REST_Request $req) use ($method, $pathBuilder) {
                // Custom header forces a CORS preflight, so other sites cannot make these calls with the cookie.
                if ($req->get_header('x_fwd_request') !== '1') {
                    return new WP_Error('fwd_forbidden', 'Forbidden', ['status' => 403]);
                }
                $session = self::session();
                if (!$session) {
                    return new WP_Error('fwd_login', 'Please log in from your client area.', ['status' => 401]);
                }
                $body = $method === 'GET' || $method === 'DELETE' ? null : (array) $req->get_json_params();
                $res = FWD_SEO_Audit_Api_Client::request($method, $pathBuilder($req), $body, $session);
                if (is_wp_error($res)) {
                    $data = $res->get_error_data();
                    return new WP_Error($res->get_error_code(), $res->get_error_message(), ['status' => $data['status'] ?? 502, 'needs' => $data['needs'] ?? null]);
                }
                $response = rest_ensure_response($res);
                $response->header('Cache-Control', 'no-store');
                return $response;
            };
        };
        $id = '(?P<id>[0-9a-f-]{36})';
        $open = '__return_true';
        register_rest_route($ns, '/me', ['methods' => 'GET', 'permission_callback' => $open, 'callback' => $proxy('GET', function () {
            return '/v1/me';
        })]);
        register_rest_route($ns, '/me/sites', ['methods' => 'POST', 'permission_callback' => $open, 'callback' => $proxy('POST', function () {
            return '/v1/me/sites';
        })]);
        register_rest_route($ns, '/me/sites/' . $id, ['methods' => 'DELETE', 'permission_callback' => $open, 'callback' => $proxy('DELETE', function ($r) {
            return '/v1/me/sites/' . $r['id'];
        })]);
        register_rest_route($ns, '/me/sites/' . $id . '/audits', ['methods' => 'POST', 'permission_callback' => $open, 'callback' => $proxy('POST', function ($r) {
            return '/v1/me/sites/' . $r['id'] . '/audits';
        })]);
        register_rest_route($ns, '/me/audits/' . $id, ['methods' => 'GET', 'permission_callback' => $open, 'callback' => $proxy('GET', function ($r) {
            return '/v1/me/audits/' . $r['id'];
        })]);
        register_rest_route($ns, '/me/google/connect', ['methods' => 'POST', 'permission_callback' => $open, 'callback' => $proxy('POST', function () {
            return '/v1/me/google/connect';
        })]);
        register_rest_route($ns, '/me/google', ['methods' => 'DELETE', 'permission_callback' => $open, 'callback' => $proxy('DELETE', function () {
            return '/v1/me/google';
        })]);
        register_rest_route($ns, '/me/google/properties', ['methods' => 'GET', 'permission_callback' => $open, 'callback' => $proxy('GET', function () {
            return '/v1/me/google/properties';
        })]);
        register_rest_route($ns, '/me/sites/' . $id . '/property', ['methods' => 'POST', 'permission_callback' => $open, 'callback' => $proxy('POST', function ($r) {
            return '/v1/me/sites/' . $r['id'] . '/property';
        })]);
        register_rest_route($ns, '/me/sites/' . $id . '/keywords', ['methods' => 'POST', 'permission_callback' => $open, 'callback' => $proxy('POST', function ($r) {
            return '/v1/me/sites/' . $r['id'] . '/keywords';
        })]);
        register_rest_route($ns, '/me/sites/' . $id . '/keywords/(?P<kid>[0-9a-f-]{36})', ['methods' => 'DELETE', 'permission_callback' => $open, 'callback' => $proxy('DELETE', function ($r) {
            return '/v1/me/sites/' . $r['id'] . '/keywords/' . $r['kid'];
        })]);
        register_rest_route($ns, '/me/sites/' . $id . '/rankings', ['methods' => 'GET', 'permission_callback' => $open, 'callback' => $proxy('GET', function ($r) {
            return '/v1/me/sites/' . $r['id'] . '/rankings' . ($r['fresh'] === '1' ? '?fresh=1' : '');
        })]);
        register_rest_route($ns, '/me/logout', ['methods' => 'POST', 'permission_callback' => $open, 'callback' => function () {
            setcookie(self::COOKIE, '', ['expires' => time() - 3600, 'path' => '/', 'secure' => is_ssl(), 'httponly' => true, 'samesite' => 'Lax']);
            return ['ok' => true];
        }]);
    }

    public static function render()
    {
        $s = FWD_SEO_Audit_Settings::get();
        wp_enqueue_style('fwd-seo-audit');
        wp_enqueue_script('fwd-seo-audit');
        wp_enqueue_script('fwd-seo-dashboard', FWD_SEO_AUDIT_URL . 'assets/dashboard.js', ['fwd-seo-audit'], FWD_SEO_AUDIT_VERSION, true);
        wp_localize_script('fwd-seo-audit', 'FWDSeoAudit', [
            'api' => esc_url_raw(rest_url(FWD_SEO_Audit_Rest::NS)),
            'ctaUrl' => $s['cta_url'],
            'ctaText' => $s['cta_text'],
            'pricingUrl' => $s['pricing_url'],
            'clientArea' => $s['client_area_url'],
        ]);
        $error = isset($_GET['fwd_error']) ? sanitize_text_field(wp_unslash($_GET['fwd_error'])) : '';
        ob_start();
        ?>
        <div class="fwd-audit fwd-dash" data-fwd-dashboard>
            <?php if ($error) : ?><p class="fwd-audit__error"><?php echo esc_html($error); ?></p><?php endif; ?>
            <div class="fwd-dash__body"><p>Loading your dashboard…</p></div>
        </div>
        <?php
        return ob_get_clean();
    }
}
