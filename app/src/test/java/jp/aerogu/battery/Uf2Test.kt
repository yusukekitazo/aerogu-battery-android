package jp.aerogu.battery

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class Uf2Test {
    private fun uf2(
        blocks: Int = 3, start: Int = 0x27000, family: Int = 0xADA52840.toInt(), total: Int = blocks
    ): ByteArray {
        val b = ByteBuffer.allocate(blocks * 512).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until blocks) {
            b.position(i * 512)
            intArrayOf(0x0A324655, 0x9E5D5157.toInt(), 0x2000, start + i * 256, 256, i, total, family)
                .forEach { b.putInt(it) }
            b.putInt(i * 512 + 508, 0x0AB16F30)
        }
        return b.array()
    }

    @Test fun acceptsAnApplication() = assertNull(Uf2.check(uf2()))

    @Test
    fun comparesTheFileWithTheBoard() {
        val info = { model: String, id: String, sd: String ->
            "UF2 Bootloader 0.6.1 lib/nrfx (v2.0.0)\r\nModel: $model\r\nBoard-ID: $id\r\nDate: Nov 12 2021\r\n$sd"
        }
        val xiao = info("Seeed XIAO nRF52840", "nRF52840-SeeedXiao-v1", "SoftDevice: S140 7.3.0\r\n")
        assertNull(Uf2.boardProblem(xiao, uf2()))
        assertNotNull("SoftDevice 6 file on 7", Uf2.boardProblem(xiao, uf2(start = 0x26000)))
        assertNull(Uf2.boardProblem(info("nice!nano", "nRF52840-nicenano", "SoftDevice: S140 version 6.1.1\r\n"), uf2(start = 0x26000)))
        assertNull(Uf2.boardProblem(info("Seeed XIAO nRF52840", "nRF52840-SeeedXiaoSense-v1", ""), uf2()))
        // Used to pass because of its name.
        assertNotNull(Uf2.boardProblem(info("Seeeduino XIAO", "SAMD21G18A-XIAO-v0", ""), uf2()))
        assertNotNull(Uf2.boardProblem(info("Raspberry Pi RP2", "RPI-RP2", ""), uf2()))
    }

    @Test
    fun refusesEverythingElse() {
        assertNotNull(Uf2.check(ByteArray(0)))
        assertNotNull(Uf2.check(ByteArray(512)))
        assertNotNull(Uf2.check(uf2().copyOf(700)))
        assertNotNull("truncated", Uf2.check(uf2(blocks = 3, total = 4)))
        assertNotNull("settings area", Uf2.check(uf2(start = 0xEC000)))
        assertNotNull("SoftDevice area", Uf2.check(uf2(start = 0x1000)))
        assertNotNull("other chip", Uf2.check(uf2(family = 0x1234)))
    }
}
