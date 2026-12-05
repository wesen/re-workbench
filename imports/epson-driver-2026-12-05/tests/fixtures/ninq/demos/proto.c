/* A controller's serial protocol: 0x7e, length, command, payload, crc16. rx_byte() is the receive state
 * machine; commands go through a table of function pointers. For CFG, call graph and data-table presets. */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

enum { WAIT_SOF, LEN, CMD, PAYLOAD, CRC_HI, CRC_LO };
int rx_state = WAIT_SOF;
static uint8_t rx_len, rx_cmd, rx_n;
static uint8_t rx_buf[64];
static uint16_t rx_crc;
static int speed, running;
static unsigned frames_ok, frames_bad;

uint16_t crc16(const uint8_t *p, int n) {
    uint16_t c = 0xffff;
    for (int i = 0; i < n; i++) {
        c ^= p[i] << 8;
        for (int b = 0; b < 8; b++) c = (c & 0x8000) ? (c << 1) ^ 0x1021 : c << 1;
    }
    return c;
}

static int cmd_ping(const uint8_t *p, int n) { puts("pong"); return 0; }
static int cmd_set_speed(const uint8_t *p, int n) {
    if (n < 2) return -1;
    speed = p[0] << 8 | p[1];
    printf("speed %d\n", speed);
    return 0;
}
static int cmd_start(const uint8_t *p, int n) { running = 1; puts("start"); return 0; }
static int cmd_stop(const uint8_t *p, int n) { running = 0; puts("stop"); return 0; }
static int cmd_status(const uint8_t *p, int n) { printf("status %d %d %u %u\n", running, speed, frames_ok, frames_bad); return 0; }

typedef int (*handler_t)(const uint8_t *, int);
struct command { uint8_t cmd; handler_t fn; const char *name; };
const struct command COMMANDS[] = {
    { 0x01, cmd_ping, "ping" }, { 0x21, cmd_set_speed, "set-speed" }, { 0x30, cmd_start, "start" },
    { 0x31, cmd_stop, "stop" }, { 0x40, cmd_status, "status" },
};

int dispatch(uint8_t cmd, const uint8_t *p, int n) {
    for (unsigned i = 0; i < sizeof COMMANDS / sizeof COMMANDS[0]; i++)
        if (COMMANDS[i].cmd == cmd) return COMMANDS[i].fn(p, n);
    printf("unknown command 0x%02x\n", cmd);
    return -1;
}

static void frame_done(void) {
    uint8_t all[66];
    all[0] = rx_cmd;
    memcpy(all + 1, rx_buf, rx_n);
    if (crc16(all, rx_n + 1) == rx_crc) { frames_ok++; dispatch(rx_cmd, rx_buf, rx_n); }
    else frames_bad++;
}

void rx_byte(uint8_t b) {
    if (rx_state == WAIT_SOF) {
        if (b == 0x7e) rx_state = LEN;
    } else if (rx_state == LEN) {
        rx_len = b; rx_n = 0;
        rx_state = b > sizeof rx_buf ? WAIT_SOF : CMD;
    } else if (rx_state == CMD) {
        rx_cmd = b;
        rx_state = rx_len ? PAYLOAD : CRC_HI;
    } else if (rx_state == PAYLOAD) {
        rx_buf[rx_n++] = b;
        if (rx_n == rx_len) rx_state = CRC_HI;
    } else if (rx_state == CRC_HI) {
        rx_crc = b << 8;
        rx_state = CRC_LO;
    } else {
        rx_crc |= b;
        rx_state = WAIT_SOF;
        frame_done();
    }
}

int main(int argc, char **argv) {
    int c;
    while ((c = getchar()) != EOF) rx_byte((uint8_t)c);
    return frames_bad ? 1 : 0;
}
