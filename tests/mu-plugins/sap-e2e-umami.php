<?php
/**
 * Test-only Umami configuration, mapped into wp-env by .wp-env.json.
 *
 * Active only on requests carrying ?e2e_umami=1, so every other test keeps
 * running against a site with tracking switched off (the default). It answers
 * the three Umami options the way a configured site would; the script URL
 * points at a stub written by tests/make-fixtures.mjs that records events
 * instead of sending them.
 */

defined('ABSPATH') || exit;

// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- test switch, read-only
if (isset($_GET['e2e_umami']) && sanitize_key(wp_unslash($_GET['e2e_umami'])) === '1') {
    add_filter('pre_option_sap_umami_tracking', function () {
        return '1';
    });
    add_filter('pre_option_sap_umami_script_url', function () {
        return content_url('/uploads/sap-test/umami-stub.js');
    });
    add_filter('pre_option_sap_umami_website_id', function () {
        return 'e2e-website-id';
    });
}
