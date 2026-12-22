<?php
/**
 * Test-only query counter, mapped into wp-env by .wp-env.json.
 *
 * Active only on requests carrying ?e2e_queries=1. It makes WordPress record
 * its database queries and prints, at the end of the page, how many of them
 * touched the plugin's themes table:
 *
 *   <meta name="sap-e2e-theme-queries" content="1">
 *
 * A mu-plugin loads before regular plugins, so the constant is in place
 * before the player's first query.
 */

defined('ABSPATH') || exit;

// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- test switch, read-only
if (isset($_GET['e2e_queries']) && sanitize_key(wp_unslash($_GET['e2e_queries'])) === '1') {
    if (!defined('SAVEQUERIES')) {
        define('SAVEQUERIES', true);
    }

    add_action('wp_footer', function () {
        global $wpdb;
        $count = 0;
        foreach ((array) $wpdb->queries as $query) {
            if (strpos($query[0], 'sap_themes') !== false) {
                $count++;
            }
        }
        echo '<meta name="sap-e2e-theme-queries" content="' . esc_attr($count) . '">' . "\n";
    }, PHP_INT_MAX);
}
