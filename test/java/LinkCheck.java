import com.the5seas.whiteboard.Link;
import java.util.*;
/** The phone's real connection code, run on this computer against the real laptop side. Repeats every line it hears on the screen, sends every line typed in. */
public class LinkCheck {
    public static void main(String[] a) throws Exception {
        final Link l = new Link(Arrays.asList(a[0].split(",")), Integer.parseInt(a[1]), Base64.getUrlDecoder().decode(a[2]), new Link.Listener() {
            public void open() { System.out.println("OPEN"); } public void message(String m) { System.out.println("MSG " + m); } public void closed() { System.out.println("CLOSED"); }
        });
        l.start(); Scanner s = new Scanner(System.in, "UTF-8"); while (s.hasNextLine()) l.send(s.nextLine());
    }
}
