package dev.jobsearch.phone;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** The phone's half of src/phone/box.ts: the mailbox's name and one key for each direction, from the scanned secret. */
final class Box {
    static final String SCHEME = "jobsearch1";
    final String name;
    private final byte[] fromLaptop;
    private final byte[] fromPhone;

    Box(byte[] secret) throws GeneralSecurityException {
        if (secret.length != 32) throw new GeneralSecurityException("not a pairing secret");
        StringBuilder hex = new StringBuilder();
        for (byte b : derive(secret, "box")) hex.append(String.format("%02x", b));
        name = hex.toString();
        fromLaptop = derive(secret, "from laptop");
        fromPhone = derive(secret, "from phone");
    }

    /** HKDF with SHA-256, an empty salt and one block out. */
    private static byte[] derive(byte[] secret, String what) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(new byte[32], "HmacSHA256"));
        byte[] prk = mac.doFinal(secret);
        mac.init(new SecretKeySpec(prk, "HmacSHA256"));
        mac.update((SCHEME + " " + what).getBytes(StandardCharsets.UTF_8));
        mac.update((byte) 1);
        return mac.doFinal();
    }

    String seal(String slot, String letter) throws GeneralSecurityException {
        byte[] iv = new byte[12];
        new SecureRandom().nextBytes(iv);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(fromPhone, "AES"), new GCMParameterSpec(128, iv));
        c.updateAAD(slot.getBytes(StandardCharsets.UTF_8));
        byte[] sealed = c.doFinal(letter.getBytes(StandardCharsets.UTF_8));
        byte[] out = Arrays.copyOf(iv, 12 + sealed.length);
        System.arraycopy(sealed, 0, out, 12, sealed.length);
        return Base64.getEncoder().encodeToString(out);
    }

    /** Opens a letter from the laptop. Throws when the laptop did not write it for this slot. */
    String open(String slot, String sealed) throws GeneralSecurityException {
        byte[] b;
        try {
            b = Base64.getDecoder().decode(sealed);
        } catch (IllegalArgumentException e) {
            throw new GeneralSecurityException("not a letter", e);
        }
        if (b.length < 28) throw new GeneralSecurityException("not a letter");
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(fromLaptop, "AES"), new GCMParameterSpec(128, b, 0, 12));
        c.updateAAD(slot.getBytes(StandardCharsets.UTF_8));
        return new String(c.doFinal(b, 12, b.length - 12), StandardCharsets.UTF_8);
    }
}
