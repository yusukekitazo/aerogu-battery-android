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
    fun refusesEverythingElse() {
        assertNotNull(Uf2.check(ByteArray(0)))
        assertNotNull(Uf2.check(ByteArray(512)))
        assertNotNull(Uf2.check(uf2().copyOf(700)))
        assertNotNull("truncated", Uf2.check(uf2(blocks = 3, total = 4)))
        assertNotNull("bootloader area", Uf2.check(uf2(start = 0xF4000)))
        assertNotNull("SoftDevice area", Uf2.check(uf2(start = 0x1000)))
        assertNotNull("other chip", Uf2.check(uf2(family = 0x1234)))
    }
}
