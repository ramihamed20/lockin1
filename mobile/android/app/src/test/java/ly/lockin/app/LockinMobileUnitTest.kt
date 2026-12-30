package ly.lockin.app

import ly.lockin.app.plugins.LockinDeviceInfoPlugin
import ly.lockin.app.plugins.LockinInsetsPlugin
import ly.lockin.app.plugins.LockinSecureStoragePlugin
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LockinMobileUnitTest {

    @Test
    fun secureStorageIvFramingRoundTrip() {
        val iv = byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12)
        val cipher = "encrypted-token-payload".toByteArray()
        val packed = LockinSecureStoragePlugin.packIvAndCiphertext(iv, cipher)
        val (unpackedIv, unpackedCipher) = LockinSecureStoragePlugin.unpackIvAndCiphertext(packed)
        assertArrayEquals(iv, unpackedIv)
        assertArrayEquals(cipher, unpackedCipher)
    }

    @Test
    fun insetsPxToDpConversion() {
        assertEquals(0, LockinInsetsPlugin.pxToDp(0, 3.0f))
        assertEquals(24, LockinInsetsPlugin.pxToDp(72, 3.0f))
        assertEquals(32, LockinInsetsPlugin.pxToDp(64, 2.0f))
        assertEquals(0, LockinInsetsPlugin.pxToDp(-10, 2.0f))
    }

    @Test
    fun deviceInfoMemoryAndNameHelpers() {
        assertEquals(2048L, LockinDeviceInfoPlugin.bytesToMb(2L * 1024L * 1024L * 1024L))
        assertTrue(LockinDeviceInfoPlugin.isConstrainedRamMb(2048L))
        assertTrue(LockinDeviceInfoPlugin.isConstrainedRamMb(3072L))
        assertFalse(LockinDeviceInfoPlugin.isConstrainedRamMb(6144L))
        assertFalse(LockinDeviceInfoPlugin.isConstrainedRamMb(0L))
        assertEquals("Samsung SM-S918B", LockinDeviceInfoPlugin.formatDeviceName("Samsung", "SM-S918B"))
        assertEquals("Pixel 8", LockinDeviceInfoPlugin.formatDeviceName("Pixel", "Pixel 8"))
    }

    @Test
    fun secureStorageFlavorIsolation() {
        val stagingAlias = LockinSecureStoragePlugin.scopedKeyAlias("ly.lockin.app.staging")
        val prodAlias = LockinSecureStoragePlugin.scopedKeyAlias("ly.lockin.app")
        val stagingPrefs = LockinSecureStoragePlugin.scopedPrefsName("ly.lockin.app.staging")
        val prodPrefs = LockinSecureStoragePlugin.scopedPrefsName("ly.lockin.app")
        assertTrue(stagingAlias != prodAlias)
        assertTrue(stagingPrefs != prodPrefs)
        assertTrue(stagingAlias.startsWith("ly.lockin.app.staging."))
        assertTrue(prodAlias.startsWith("ly.lockin.app."))
    }
}
