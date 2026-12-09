<?php
/**
 * Plugin Name: FWD SEO Audit
 * Description: SEO audit tool for Final Web Design. Shortcodes: [fwd_seo_audit] (free audit) and [fwd_seo_dashboard] (subscribers).
 * Version: 0.1.0
 * Author: Final Web Design
 * Requires PHP: 7.4
 * Text Domain: fwd-seo-audit
 */

if (!defined('ABSPATH')) {
    exit;
}

define('FWD_SEO_AUDIT_VERSION', '0.1.0');
define('FWD_SEO_AUDIT_FILE', __FILE__);
define('FWD_SEO_AUDIT_DIR', plugin_dir_path(__FILE__));
define('FWD_SEO_AUDIT_URL', plugin_dir_url(__FILE__));

require_once FWD_SEO_AUDIT_DIR . 'includes/class-settings.php';
require_once FWD_SEO_AUDIT_DIR . 'includes/class-api-client.php';
require_once FWD_SEO_AUDIT_DIR . 'includes/class-leads.php';
require_once FWD_SEO_AUDIT_DIR . 'includes/class-rest.php';
require_once FWD_SEO_AUDIT_DIR . 'includes/class-shortcode.php';
require_once FWD_SEO_AUDIT_DIR . 'includes/class-dashboard.php';

FWD_SEO_Audit_Settings::init();
FWD_SEO_Audit_Leads::init();
FWD_SEO_Audit_Rest::init();
FWD_SEO_Audit_Shortcode::init();
FWD_SEO_Audit_Dashboard::init();

register_activation_hook(__FILE__, ['FWD_SEO_Audit_Leads', 'install']);
