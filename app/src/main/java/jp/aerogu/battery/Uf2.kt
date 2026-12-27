package jp.aerogu.battery

import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Refuses anything that is not a complete UF2 application for an nRF52840. */
object Uf2 {
    private const val NRF52840 = 0xADA52840.toInt()

    /** Below this is the SoftDevice, from 0xEC000 the stored settings and pairings. */
    private val APPLICATION = 0x26000L until 0xEC000L

    /** @return what is wrong, or null when the file is good */
    fun check(data: ByteArray): String? {
        if (data.isEmpty() || data.size % 512 != 0) return "FWのファイルが壊れています"
        val buffer = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
        val count = data.size / 512
        for (block in 0 until count) {
            val at = block * 512
            val magic = buffer.getInt(at) == 0x0A324655 &&
                buffer.getInt(at + 4) == 0x9E5D5157.toInt() &&
                buffer.getInt(at + 508) == 0x0AB16F30
            if (!magic) return "FWのファイルが壊れています"
            if (buffer.getInt(at + 20) != block || buffer.getInt(at + 24) != count) {
                return "FWのファイルが途中で切れています"
            }
            val address = buffer.getInt(at + 12).toLong() and 0xFFFFFFFFL
            val size = buffer.getInt(at + 16)
            if (size !in 1..476 || address !in APPLICATION || address + size > APPLICATION.last + 1) {
                return "書き込み先が想定と違うFWです"
            }
            if (buffer.getInt(at + 28) != NRF52840) return "XIAO nRF52840用のFWではありません"
        }
        return null
    }
}
