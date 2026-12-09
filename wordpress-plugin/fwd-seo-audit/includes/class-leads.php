<?php
if (!defined('ABSPATH')) {
    exit;
}

/** Stores who ran an audit and sends the notification emails. */
class FWD_SEO_Audit_Leads
{
    public static function table()
    {
        global $wpdb;
        return $wpdb->prefix . 'fwd_seo_audit_leads';
    }

    public static function init()
    {
        add_action('plugins_loaded', function () {
            if (get_option('fwd_seo_audit_db') !== FWD_SEO_AUDIT_VERSION) {
                self::install();
            }
        });
    }

    public static function install()
    {
        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $table = self::table();
        $charset = $wpdb->get_charset_collate();
        dbDelta("CREATE TABLE $table (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            audit_id CHAR(36) NOT NULL,
            site VARCHAR(255) NOT NULL,
            email VARCHAR(190) NOT NULL,
            report_url TEXT NOT NULL,
            score TINYINT UNSIGNED NULL,
            grade CHAR(1) NULL,
            notified TINYINT(1) NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL,
            PRIMARY KEY  (id),
            UNIQUE KEY audit_id (audit_id),
            KEY email (email)
        ) $charset;");
        update_option('fwd_seo_audit_db', FWD_SEO_AUDIT_VERSION);
    }

    public static function add($audit_id, $site, $email, $report_url)
    {
        global $wpdb;
        $wpdb->insert(self::table(), [
            'audit_id' => $audit_id,
            'site' => $site,
            'email' => $email,
            'report_url' => $report_url,
            'created_at' => current_time('mysql'),
        ]);
    }

    /** Called when an audit is first seen finished. Sends emails once. */
    public static function complete($audit)
    {
        global $wpdb;
        $lead = $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::table() . ' WHERE audit_id = %s', $audit['id']));
        if (!$lead || (int) $lead->notified === 1) {
            return;
        }
        $score = $audit['result']['score']['overall'] ?? null;
        $grade = $audit['result']['score']['grade'] ?? null;
        // Claim the row first so two polls cannot both send.
        $claimed = $wpdb->update(self::table(), ['notified' => 1, 'score' => $score, 'grade' => $grade], ['id' => $lead->id, 'notified' => 0]);
        if (!$claimed) {
            return;
        }
        $summary = $audit['result']['summary'] ?? [];
        $site = $lead->site;
        $issues = sprintf(
            '%d critical, %d warnings, %d notices',
            $summary['critical'] ?? 0,
            $summary['warnings'] ?? 0,
            $summary['notices'] ?? 0
        );

        $notify = FWD_SEO_Audit_Settings::get('notify_email');
        if ($notify) {
            wp_mail(
                $notify,
                sprintf('New SEO audit lead: %s (score %s)', $site, $score ?? 'n/a'),
                "Email: {$lead->email}\nWebsite: {$site}\nScore: {$score}/100 ({$grade})\nIssues: {$issues}\n\nReport: {$lead->report_url}\n",
                ['Reply-To: ' . $lead->email]
            );
        }

        if (FWD_SEO_Audit_Settings::get('email_visitor') === '1') {
            $cta = FWD_SEO_Audit_Settings::get('cta_url');
            $body = "Hi,\n\nYour free SEO audit for {$site} is ready.\n\n"
                . "Overall score: {$score}/100 (grade {$grade})\nIssues found: {$issues}\n\n"
                . "See the full report: {$lead->report_url}\n\n"
                . ($cta ? "Want help fixing these? Book a free call: {$cta}\n\n" : '')
                . "Final Web Design\n" . home_url('/') . "\n";
            wp_mail($lead->email, "Your SEO audit for {$site}", $body);
        }
    }

    public static function render_table()
    {
        global $wpdb;
        $rows = $wpdb->get_results('SELECT * FROM ' . self::table() . ' ORDER BY id DESC LIMIT 50');
        if (!$rows) {
            echo '<p>No audits yet.</p>';
            return;
        }
        echo '<table class="widefat striped"><thead><tr><th>Date</th><th>Email</th><th>Website</th><th>Score</th><th>Report</th></tr></thead><tbody>';
        foreach ($rows as $r) {
            printf(
                '<tr><td>%s</td><td><a href="mailto:%s">%s</a></td><td>%s</td><td>%s</td><td><a href="%s" target="_blank" rel="noopener">View</a></td></tr>',
                esc_html($r->created_at),
                esc_attr($r->email),
                esc_html($r->email),
                esc_html($r->site),
                $r->score === null ? '…' : esc_html($r->score . ' (' . $r->grade . ')'),
                esc_url($r->report_url)
            );
        }
        echo '</tbody></table>';
    }
}
