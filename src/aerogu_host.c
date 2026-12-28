/*
 * Turns zmk-layout-shift's maps on and off for the connection in use.
 * Nothing is saved: the settings are part of the firmware.
 *
 * SPDX-License-Identifier: MIT
 */
#define DT_DRV_COMPAT aerogu_host

#include <zephyr/device.h>
#include <zephyr/init.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>

#include <zmk/endpoints.h>
#include <zmk/event_manager.h>
#include <zmk/events/endpoint_changed.h>
#include <zmk/keymap.h>

#if IS_ENABLED(CONFIG_ZMK_OS_DETECTION)
#include <cormoran/os-detection/os_detection.h>
#endif

LOG_MODULE_DECLARE(zmk, CONFIG_ZMK_LOG_LEVEL);

/* From zmk-layout-shift. */
bool layout_shift_map_update(const struct device *dev, bool active);

#define HOSTS 6
#define BY_OS 255
BUILD_ASSERT(DT_INST_PROP_LEN(0, command) == HOSTS, "command needs 6 values: USB, BT_SEL 0-4");
BUILD_ASSERT(DT_INST_PROP_LEN(0, jis) == HOSTS, "jis needs 6 values: USB, BT_SEL 0-4");

BUILD_ASSERT(DT_INST_PROP_LEN(0, os_jis) == 3, "os-jis needs 3 values: Windows, Apple, Android/Linux");

BUILD_ASSERT(DT_INST_PROP_LEN(0, first_layer) == HOSTS, "first-layer needs 6 values");
BUILD_ASSERT(DT_INST_PROP_LEN(0, os_first_layer) == 3, "os-first-layer needs 3 values");

enum { COMMAND_NEVER, COMMAND_ALWAYS, COMMAND_AUTO };
enum { JIS_NO, JIS_YES, JIS_BY_OS };

static const uint32_t command[] = DT_INST_PROP(0, command);
static const uint32_t jis[] = DT_INST_PROP(0, jis);
static const uint32_t os_jis[] = DT_INST_PROP(0, os_jis);
static const uint32_t first_layer[] = DT_INST_PROP(0, first_layer);
static const uint32_t os_first_layer[] = DT_INST_PROP(0, os_first_layer);
static const struct device *const swap_map = DEVICE_DT_GET(DT_INST_PHANDLE(0, swap));
static const struct device *const jis_map = DEVICE_DT_GET(DT_NODELABEL(aerogu_us_to_jis));

static bool is_apple(void) {
#if IS_ENABLED(CONFIG_ZMK_OS_DETECTION)
    enum zmk_os os = zmk_os_detection_current();
    return os == ZMK_OS_MACOS || os == ZMK_OS_IOS;
#else
    return false;
#endif
}

/* The value for the system on the other side, 0 while it is not known. */
static uint32_t by_os(const uint32_t *values) {
#if IS_ENABLED(CONFIG_ZMK_OS_DETECTION)
    switch (zmk_os_detection_current()) {
    case ZMK_OS_WINDOWS:
        return values[0];
    case ZMK_OS_MACOS:
    case ZMK_OS_IOS:
        return values[1];
    /* Over USB an Android phone looks like Linux. */
    case ZMK_OS_ANDROID:
    case ZMK_OS_LINUX:
        return values[2];
    default:
        return 0;
    }
#else
    return 0;
#endif
}

static int current_host(void) {
    struct zmk_endpoint_instance endpoint = zmk_endpoint_get_selected();

    if (endpoint.transport == ZMK_TRANSPORT_USB) {
        return 0;
    }
    if (endpoint.transport == ZMK_TRANSPORT_BLE && endpoint.ble.profile_index < HOSTS - 1) {
        return 1 + endpoint.ble.profile_index;
    }
    return -1;
}

/* The layer this module has switched on, 0 = none. */
static uint32_t held;

static void apply_layer(struct k_work *work) {
    int host = current_host();
    uint32_t layer = host < 0 ? 0 : first_layer[host] == BY_OS ? by_os(os_first_layer) : first_layer[host];

    if (layer >= ZMK_KEYMAP_LAYERS_LEN) {
        layer = 0;
    }
    if (held && held != layer) {
        zmk_keymap_layer_deactivate(zmk_keymap_layer_index_to_id(held), true);
    }
    if (layer) {
        zmk_keymap_layer_activate(zmk_keymap_layer_index_to_id(layer), true);
    }
    held = layer;
}
/*
 * Later than the event itself: zmk-feature-default-layer, where a keyboard has it, answers
 * the same event by switching off every layer it was not told about.
 */
static K_WORK_DELAYABLE_DEFINE(layer_work, apply_layer);

static void apply(void) {
    int host = current_host();

    bool swap = host >= 0 && (command[host] == COMMAND_ALWAYS ||
                              (command[host] == COMMAND_AUTO && is_apple()));
    bool to_jis = host >= 0 && (jis[host] == JIS_YES || (jis[host] == JIS_BY_OS && by_os(os_jis)));

    layout_shift_map_update(swap_map, swap);
    layout_shift_map_update(jis_map, to_jis);
    k_work_reschedule(&layer_work, K_MSEC(50));
    LOG_INF("aerogu-host: host %d swap %d jis %d", host, swap, to_jis);
}

static int listener(const zmk_event_t *eh) {
    apply();
    return ZMK_EV_EVENT_BUBBLE;
}

ZMK_LISTENER(aerogu_host, listener);
ZMK_SUBSCRIPTION(aerogu_host, zmk_endpoint_changed);
#if IS_ENABLED(CONFIG_ZMK_OS_DETECTION)
ZMK_SUBSCRIPTION(aerogu_host, zmk_os_changed);
#endif

static void first(struct k_work *work) { apply(); }
static K_WORK_DELAYABLE_DEFINE(first_work, first);

/* The connection may have been chosen before this listener could hear of it. */
static int init(void) {
    k_work_schedule(&first_work, K_SECONDS(1));
    return 0;
}
SYS_INIT(init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);
