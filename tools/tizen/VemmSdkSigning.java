package keycertificategenerator;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import org.tizen.common.sign.signer.TizenSigner;

/** Passes private inputs to the installed SDK in memory, never process arguments. */
public final class VemmSdkSigning {
    public static void main(String[] args) throws Exception {
        if (args.length < 3) {
            throw new IllegalArgumentException("Expected mode, SDK directory and target");
        }
        String password = new BufferedReader(
            new InputStreamReader(System.in, StandardCharsets.UTF_8)).readLine();
        if (password == null || password.length() < 24) {
            throw new IllegalArgumentException("Strong signing input required on standard input");
        }
        PrintStream console = System.out;
        PrintStream errors = System.err;
        ByteArrayOutputStream diagnostics = new ByteArrayOutputStream();
        PrintStream quiet = new PrintStream(diagnostics, true, "UTF-8");
        System.setOut(quiet);
        System.setErr(quiet);
        boolean passed = false;
        try {
            Path sdk = Paths.get(args[1]);
            if ("generate".equals(args[0])) {
                TizenKeyCertificateGenerator.main(new String[] {
                    "-cg", sdk.resolve("tools/certificate-generator").toString(),
                    "-k", args[2], "-p", password,
                    "-a", "vemm-public-author-v1", "-cn", "Vemm Public Release"
                });
                passed = Files.isRegularFile(Paths.get(args[2]));
            } else if ("sign".equals(args[0]) && args.length == 5) {
                Path distributor = sdk.resolve(
                    "tools/certificate-generator/certificates/distributor");
                if (!"old".equals(args[4]) && !"new".equals(args[4])) {
                    throw new IllegalArgumentException("Expected SDK distributor version");
                }
                String suffix = "new".equals(args[4]) ? "-new" : "";
                TizenSigner.main(new String[] {
                    args[2], "", args[3], password,
                    distributor.resolve("tizen-distributor-signer" + suffix + ".p12").toString(),
                    "tizenpkcs12passfordsigner",
                    distributor.resolve("tizen-distributor-ca" + suffix + ".cer").toString(),
                    "", "", "", ""
                });
                passed = Files.isRegularFile(Paths.get(args[2], "author-signature.xml"))
                    && Files.isRegularFile(Paths.get(args[2], "signature1.xml"));
            } else {
                throw new IllegalArgumentException("Unsupported SDK operation");
            }
        } catch (Exception failure) {
            console.println("Installed SDK operation failed: " + failure.getClass().getName());
        } finally {
            System.setOut(console);
            System.setErr(errors);
            quiet.close();
        }
        if (!passed) {
            String safe = new String(diagnostics.toByteArray(), StandardCharsets.UTF_8)
                .replace(password, "[REDACTED]");
            if ("generate".equals(args[0])) {
                for (String line : safe.split("\\r?\\n")) {
                    if (line.startsWith("Exception caught:") || line.startsWith("Error:")) {
                        console.println(line);
                    }
                }
            }
            throw new IllegalStateException("Installed SDK did not produce expected output");
        }
        console.println("Installed SDK operation completed");
    }
}
