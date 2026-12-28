package com.the5seas.whiteboard;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.zip.Deflater;
import java.util.zip.Inflater;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** The phone's end of the encrypted line to the laptop. The rules are written down in wire.js. Nothing from Android in here, so it can be tested on any computer. */
public class Link {
    public interface Listener { void open(); void message(String json); void closed(); }

    static final int FIND = 8791, MOST = 64 << 20;
    final List<String> hosts; final int port; final byte[] key; final Listener on;
    volatile boolean running = true; volatile Socket sock; volatile String last;
    volatile LinkedBlockingQueue<String> queue = new LinkedBlockingQueue<String>();

    public Link(List<String> hosts, int port, byte[] key, Listener on) { this.hosts = hosts; this.port = port; this.key = key; this.on = on; }

    public void start() { Thread t = new Thread(new Runnable() { public void run() { loop(); } }, "link"); t.setDaemon(true); t.start(); }
    public void stop() { running = false; drop(sock); }
    public boolean send(String json) { return sock != null && queue.offer(json); }

    void loop() {
        int fails = 0;
        while (running) {
            boolean worked = false;
            try {
                Socket s = connect();
                if (s != null) { worked = talk(s); }
            } catch (Exception e) { /* try again below */ }
            fails = worked ? 0 : fails + 1;
            for (int i = 0; running && i < Math.min(8, 1 + fails) * 5; i++) nap(200);
        }
    }

    Socket connect() {
        List<String> all = new ArrayList<String>();
        if (last != null) all.add(last);
        for (String h : hosts) if (!all.contains(h)) all.add(h);
        for (String h : all) { Socket s = dial(h, port); if (s != null) { last = h; return s; } if (!running) return null; }
        String[] f = find();
        if (f != null) { Socket s = dial(f[0], Integer.parseInt(f[1])); if (s != null) return s; }
        return null;
    }
    static Socket dial(String host, int port) {
        Socket s = new Socket();
        try { s.connect(new InetSocketAddress(host, port), 1500); s.setTcpNoDelay(true); s.setSoTimeout(20000); return s; } catch (Exception e) { drop(s); return null; }
    }

    /** Calls out on the Wi-Fi for the laptop, for when its address has changed. */
    String[] find() {
        DatagramSocket u = null;
        try {
            String badge = badge(key); byte[] q = ("WB?" + badge).getBytes("UTF-8");
            u = new DatagramSocket(); u.setBroadcast(true); u.setSoTimeout(700);
            List<InetAddress> to = new ArrayList<InetAddress>(); to.add(InetAddress.getByName("255.255.255.255"));
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) for (InterfaceAddress a : n.getInterfaceAddresses()) if (a.getBroadcast() != null) to.add(a.getBroadcast());
            for (int k = 0; k < 2; k++) {
                for (InetAddress a : to) try { u.send(new DatagramPacket(q, q.length, a, FIND)); } catch (Exception e) { /* not every network allows it */ }
                try {
                    DatagramPacket p = new DatagramPacket(new byte[200], 200); u.receive(p);
                    String r = new String(p.getData(), 0, p.getLength(), "UTF-8");
                    if (r.startsWith("WB!" + badge + " ")) return new String[] { p.getAddress().getHostAddress(), r.substring(r.indexOf(' ') + 1).trim() };
                } catch (java.net.SocketTimeoutException e) { /* once more */ }
            }
        } catch (Exception e) { /* no Wi-Fi */ } finally { if (u != null) u.close(); }
        return null;
    }

    static byte[] mac(byte[] key, String word, byte[] a, byte[] b) throws Exception { Mac m = Mac.getInstance("HmacSHA256"); m.init(new SecretKeySpec(key, "HmacSHA256")); m.update(word.getBytes("UTF-8")); m.update(a); return m.doFinal(b); }
    static String badge(byte[] key) throws Exception {
        MessageDigest d = MessageDigest.getInstance("SHA-256"); d.update("whiteboard-find".getBytes("UTF-8")); byte[] h = d.digest(key);
        StringBuilder s = new StringBuilder(); for (int i = 0; i < 8; i++) s.append(String.format("%02x", h[i] & 255)); return s.toString();
    }
    static byte[] crypt(int mode, byte[] key, long n, byte[] data) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, ByteBuffer.allocate(12).putInt(0).putLong(n).array())); return c.doFinal(data);
    }

    boolean talk(final Socket s) throws Exception {
        boolean opened = false; Thread writer = null;
        try {
            byte[] mine = new byte[16], theirs = new byte[16]; new SecureRandom().nextBytes(mine);
            final OutputStream out = s.getOutputStream(); DataInputStream in = new DataInputStream(new java.io.BufferedInputStream(s.getInputStream(), 65536));
            out.write("WB1\n".getBytes("UTF-8")); out.write(mine); out.flush(); in.readFully(theirs);
            final byte[] kOut = mac(key, "c2s", mine, theirs), kIn = mac(key, "s2c", mine, theirs);
            final LinkedBlockingQueue<String> q = new LinkedBlockingQueue<String>(); queue = q; sock = s;
            if (!running) return false;
            writer = new Thread(new Runnable() { public void run() {
                try {
                    long n = 0;
                    while (sock == s) {
                        String m = q.poll(5, TimeUnit.SECONDS); if (m == null) m = "{\"k\":\"ping\"}";
                        byte[] d = m.getBytes("UTF-8"); boolean z = d.length > 900; if (z) d = deflate(d);
                        byte[] p = new byte[d.length + 1]; p[0] = (byte) (z ? 1 : 0); System.arraycopy(d, 0, p, 1, d.length);
                        byte[] e = crypt(Cipher.ENCRYPT_MODE, kOut, n++, p);
                        out.write(ByteBuffer.allocate(4 + e.length).putInt(e.length).put(e).array()); if (q.isEmpty()) out.flush();
                    }
                } catch (Exception e) { drop(s); }
            } }, "link-out");
            writer.setDaemon(true); writer.start();
            on.open();                                  // the page answers with what it has
            long n = 0;
            while (running) {
                int len = in.readInt(); if (len < 17 || len > MOST) break;
                byte[] e = new byte[len]; in.readFully(e);
                byte[] p = crypt(Cipher.DECRYPT_MODE, kIn, n++, e); opened = true;
                byte[] d = p[0] == 1 ? inflate(p) : Arrays.copyOfRange(p, 1, p.length);
                String m = new String(d, "UTF-8"); if (!m.equals("{\"k\":\"ping\"}")) on.message(m);
            }
        } finally {
            boolean was = sock == s; sock = null; drop(s); if (writer != null) writer.interrupt(); if (was) on.closed();
        }
        return opened;
    }
    static byte[] deflate(byte[] d) { Deflater z = new Deflater(3); z.setInput(d); z.finish(); ByteArrayOutputStream o = new ByteArrayOutputStream(d.length / 3 + 64); byte[] b = new byte[16384]; while (!z.finished()) o.write(b, 0, z.deflate(b)); z.end(); return o.toByteArray(); }
    static byte[] inflate(byte[] p) throws Exception {
        Inflater z = new Inflater(); z.setInput(p, 1, p.length - 1); ByteArrayOutputStream o = new ByteArrayOutputStream(p.length * 4); byte[] b = new byte[32768];
        try { while (!z.finished()) { int n = z.inflate(b); if (n == 0 && (z.needsInput() || z.needsDictionary())) throw new Exception("cut off"); o.write(b, 0, n); if (o.size() > MOST * 4L) throw new Exception("too big"); } } finally { z.end(); }
        return o.toByteArray();
    }
    static void drop(Socket s) { try { if (s != null) s.close(); } catch (Exception e) { /* already gone */ } }
    static void nap(long ms) { try { Thread.sleep(ms); } catch (InterruptedException e) { /* go on */ } }
}
