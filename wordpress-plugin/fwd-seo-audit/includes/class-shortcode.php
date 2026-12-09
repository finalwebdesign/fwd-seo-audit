<?php
if (!defined('ABSPATH')) {
    exit;
}

/** [fwd_seo_audit] renders the form; the report is drawn by assets/audit.js. */
class FWD_SEO_Audit_Shortcode
{
    public static function init()
    {
        add_shortcode('fwd_seo_audit', [__CLASS__, 'render']);
        add_action('wp_enqueue_scripts', [__CLASS__, 'register_assets']);
    }

    public static function register_assets()
    {
        wp_register_style('fwd-seo-audit', FWD_SEO_AUDIT_URL . 'assets/audit.css', [], FWD_SEO_AUDIT_VERSION);
        wp_register_script('fwd-seo-audit', FWD_SEO_AUDIT_URL . 'assets/audit.js', [], FWD_SEO_AUDIT_VERSION, true);
        wp_register_script('cf-turnstile', 'https://challenges.cloudflare.com/turnstile/v0/api.js', [], null, true);
    }

    public static function render($atts)
    {
        $atts = shortcode_atts(['heading' => 'Free SEO Audit', 'button' => 'Audit My Website'], $atts, 'fwd_seo_audit');
        $s = FWD_SEO_Audit_Settings::get();
        wp_enqueue_style('fwd-seo-audit');
        wp_enqueue_script('fwd-seo-audit');
        if ($s['turnstile_site_key']) {
            wp_enqueue_script('cf-turnstile');
        }
        wp_localize_script('fwd-seo-audit', 'FWDSeoAudit', [
            'api' => esc_url_raw(rest_url(FWD_SEO_Audit_Rest::NS)),
            'ctaUrl' => $s['cta_url'],
            'ctaText' => $s['cta_text'],
            'pricingUrl' => $s['pricing_url'],
        ]);
        ob_start();
        ?>
        <div class="fwd-audit" data-fwd-audit>
            <form class="fwd-audit__form" novalidate>
                <h3 class="fwd-audit__heading"><?php echo esc_html($atts['heading']); ?></h3>
                <div class="fwd-audit__fields">
                    <label><span>Website</span>
                        <input type="text" name="url" inputmode="url" placeholder="yourwebsite.com" required autocomplete="url"></label>
                    <label><span>Email</span>
                        <input type="email" name="email" placeholder="you@company.com" required autocomplete="email"></label>
                    <button type="submit"><?php echo esc_html($atts['button']); ?></button>
                </div>
                <?php if ($s['turnstile_site_key']) : ?>
                    <div class="cf-turnstile" data-sitekey="<?php echo esc_attr($s['turnstile_site_key']); ?>" data-size="flexible"></div>
                <?php endif; ?>
                <p class="fwd-audit__note">We check up to 25 pages for technical, on-page, speed and mobile issues. Your report is free.</p>
                <p class="fwd-audit__error" role="alert" hidden></p>
            </form>
            <div class="fwd-audit__progress" hidden>
                <div class="fwd-audit__bar"><span></span></div>
                <p class="fwd-audit__status">Starting your audit…</p>
            </div>
            <div class="fwd-audit__report" hidden></div>
        </div>
        <?php
        return ob_get_clean();
    }
}
