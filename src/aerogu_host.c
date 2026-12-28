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

#if IS_ENABLED(CONFIG_ZMK_OS_DETECTION)
#include <cormoran/os-detection/os_detection.h>
#endif

LOG_MODULE_DECLARE(zmk, CONFIG_ZMK_LOG_LEVEL);

/* From zmk-layout-shift. */
bool layout_shift_map_update(const struct device *dev, bool active);

#define HOSTS 6
BUILD_ASSERT(DT_INST_PROP_LEN(0, command) == HOSTS, "command needs 6 values: USB, BT_SEL 0-4");
BUILD_ASSERT(DT_INST_PROP_LEN(0, jis) == HOSTS, "jis needs 6 values: USB, BT_SEL 0-4");

BUILD_ASSERT(DT_INST_PROP_LEN(0, os_jis) == 3, "os-jis needs 3 values: Windows, Apple, Android/Linux");

enum { COMMAND_NEVER, COMMAND_ALWAYS, COMMAND_AUTO };
enum { JIS_NO, JIS_YES, JIS_BY_OS };

static const uint32_t command[] = DT_INST_PROP(0, command);
static const uint32_t jis[] = DT_INST_PROP(0, jis);
static const uint32_t os_jis[] = DT_INST_PROP(0, os_jis);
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

static bool os_reads_jis(void) {
#if IS_ENABLED(CONFIG_ZMK_OS_DETECTION)
    switch (zmk_os_detection_current()) {
    case ZMK_OS_WINDOWS:
        return os_jis[0];
    case ZMK_OS_MACOS:
    case ZMK_OS_IOS:
        return os_jis[1];
    /* Over USB an Android phone looks like Linux. */
    case ZMK_OS_ANDROID:
    case ZMK_OS_LINUX:
        return os_jis[2];
    default:
        return false;
    }
#else
    return false;
#endif
}

static void apply(void) {
    struct zmk_endpoint_instance endpoint = zmk_endpoint_get_selected();
    int host = -1;

    if (endpoint.transport == ZMK_TRANSPORT_USB) {
        host = 0;
    } else if (endpoint.transport == ZMK_TRANSPORT_BLE && endpoint.ble.profile_index < HOSTS - 1) {
        host = 1 + endpoint.ble.profile_index;
    }

    bool swap = host >= 0 && (command[host] == COMMAND_ALWAYS ||
                              (command[host] == COMMAND_AUTO && is_apple()));
    bool to_jis = host >= 0 && (jis[host] == JIS_YES || (jis[host] == JIS_BY_OS && os_reads_jis()));

    layout_shift_map_update(swap_map, swap);
    layout_shift_map_update(jis_map, to_jis);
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
