<?php
if (!defined('ABSPATH')) {
    exit;
}

/** Settings > SEO Audit */
class FWD_SEO_Audit_Settings
{
    const OPTION = 'fwd_seo_audit_settings';

    public static function defaults()
    {
        return [
            'service_url' => '',
            'api_key' => '',
            'turnstile_site_key' => '',
            'notify_email' => get_option('admin_email'),
            'cta_url' => home_url('/contact/'),
            'cta_text' => 'Book a free strategy call',
            'pricing_url' => '',
            'client_area_url' => 'https://clients.finalwebdesign.com/clientarea.php?action=services',
            'email_visitor' => '1',
        ];
    }

    public static function get($key = null)
    {
        $opts = wp_parse_args(get_option(self::OPTION, []), self::defaults());
        return $key === null ? $opts : ($opts[$key] ?? null);
    }

    public static function init()
    {
        add_action('admin_menu', function () {
            add_options_page('SEO Audit', 'SEO Audit', 'manage_options', 'fwd-seo-audit', [__CLASS__, 'render']);
        });
        add_action('admin_init', function () {
            register_setting('fwd_seo_audit', self::OPTION, [
                'sanitize_callback' => [__CLASS__, 'sanitize'],
            ]);
        });
    }

    public static function sanitize($in)
    {
        $out = self::get();
        $out['service_url'] = esc_url_raw(rtrim($in['service_url'] ?? '', '/'));
        if (!empty($in['api_key'])) {
            $out['api_key'] = sanitize_text_field($in['api_key']);
        }
        $out['turnstile_site_key'] = sanitize_text_field($in['turnstile_site_key'] ?? '');
        $out['notify_email'] = sanitize_email($in['notify_email'] ?? '');
        $out['cta_url'] = esc_url_raw($in['cta_url'] ?? '');
        $out['cta_text'] = sanitize_text_field($in['cta_text'] ?? '');
        $out['pricing_url'] = esc_url_raw($in['pricing_url'] ?? '');
        $out['client_area_url'] = esc_url_raw($in['client_area_url'] ?? '');
        $out['email_visitor'] = empty($in['email_visitor']) ? '0' : '1';
        return $out;
    }

    public static function render()
    {
        $o = self::get();
        $name = self::OPTION;
        $health = null;
        if ($o['service_url'] && $o['api_key']) {
            $health = FWD_SEO_Audit_Api_Client::health();
        }
        ?>
        <div class="wrap">
            <h1>SEO Audit</h1>
            <p>Free audit: <code>[fwd_seo_audit]</code>. Subscriber dashboard: <code>[fwd_seo_dashboard]</code>. In Elementor, use the Shortcode widget.</p>
            <?php if ($health !== null) : ?>
                <div class="notice <?php echo is_wp_error($health) ? 'notice-error' : 'notice-success'; ?> inline"><p>
                    <?php echo is_wp_error($health) ? 'Audit service not reachable: ' . esc_html($health->get_error_message()) : 'Audit service connected.'; ?>
                </p></div>
            <?php endif; ?>
            <form method="post" action="options.php">
                <?php settings_fields('fwd_seo_audit'); ?>
                <table class="form-table" role="presentation">
                    <tr><th><label for="svc">Audit service URL</label></th>
                        <td><input id="svc" class="regular-text" type="url" name="<?php echo esc_attr($name); ?>[service_url]" value="<?php echo esc_attr($o['service_url']); ?>" placeholder="https://audit.finalwebdesign.com"></td></tr>
                    <tr><th><label for="key">API key</label></th>
                        <td><input id="key" class="regular-text" type="password" name="<?php echo esc_attr($name); ?>[api_key]" value="" placeholder="<?php echo $o['api_key'] ? 'Saved. Leave blank to keep.' : ''; ?>" autocomplete="new-password"></td></tr>
                    <tr><th><label for="ts">Cloudflare Turnstile site key</label></th>
                        <td><input id="ts" class="regular-text" type="text" name="<?php echo esc_attr($name); ?>[turnstile_site_key]" value="<?php echo esc_attr($o['turnstile_site_key']); ?>">
                        <p class="description">Optional but recommended to stop bots. The secret goes on the audit service.</p></td></tr>
                    <tr><th><label for="ne">Send new leads to</label></th>
                        <td><input id="ne" class="regular-text" type="email" name="<?php echo esc_attr($name); ?>[notify_email]" value="<?php echo esc_attr($o['notify_email']); ?>"></td></tr>
                    <tr><th><label for="cu">Call-to-action link</label></th>
                        <td><input id="cu" class="regular-text" type="url" name="<?php echo esc_attr($name); ?>[cta_url]" value="<?php echo esc_attr($o['cta_url']); ?>">
                        <input class="regular-text" type="text" name="<?php echo esc_attr($name); ?>[cta_text]" value="<?php echo esc_attr($o['cta_text']); ?>"></td></tr>
                    <tr><th><label for="pu">Subscription plans link</label></th>
                        <td><input id="pu" class="regular-text" type="url" name="<?php echo esc_attr($name); ?>[pricing_url]" value="<?php echo esc_attr($o['pricing_url']); ?>">
                        <p class="description">Where "Upgrade" buttons go, for example your WHMCS order page.</p></td></tr>
                    <tr><th><label for="ca">Client area link</label></th>
                        <td><input id="ca" class="regular-text" type="url" name="<?php echo esc_attr($name); ?>[client_area_url]" value="<?php echo esc_attr($o['client_area_url']); ?>">
                        <p class="description">Where subscribers log in (WHMCS). Shown when their dashboard session has expired.</p></td></tr>
                    <tr><th>Email the report</th>
                        <td><label><input type="checkbox" name="<?php echo esc_attr($name); ?>[email_visitor]" value="1" <?php checked($o['email_visitor'], '1'); ?>> Send visitors a link to their report</label></td></tr>
                </table>
                <?php submit_button(); ?>
            </form>
            <h2>Recent leads</h2>
            <?php FWD_SEO_Audit_Leads::render_table(); ?>
        </div>
        <?php
    }
}
