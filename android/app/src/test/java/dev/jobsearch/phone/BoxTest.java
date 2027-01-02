package dev.jobsearch.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.security.GeneralSecurityException;
import java.util.Arrays;
import org.junit.Test;

/** The values src/phone/box.ts gives for the same secret (tests/phone.test.ts). */
public class BoxTest {
    private static Box box() throws GeneralSecurityException {
        byte[] secret = new byte[32];
        Arrays.fill(secret, (byte) 7);
        return new Box(secret);
    }

    @Test
    public void derivesWhatTheLaptopDerives() throws Exception {
        assertEquals("a7a5d73a7935bb428f3f747c27c1bb95103747e7daa5d40989e7950d18fca66e", box().name);
    }

    @Test
    public void opensWhatTheLaptopWrote() throws Exception {
        assertEquals("{\"at\":1}", box().open("state", "+H9Xj8atDKQQqKHOoc+Pr6meEHbpVJ1a7c1rgv9+gxTGvx9j"));
        assertThrows(GeneralSecurityException.class, () -> box().open("tap:1", "+H9Xj8atDKQQqKHOoc+Pr6meEHbpVJ1a7c1rgv9+gxTGvx9j"));
    }
}
