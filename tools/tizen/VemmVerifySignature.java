import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.Security;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Base64;
import java.util.HashSet;
import java.util.Set;
import javax.xml.XMLConstants;
import javax.xml.crypto.OctetStreamData;
import javax.xml.crypto.URIReferenceException;
import javax.xml.crypto.dsig.XMLSignature;
import javax.xml.crypto.dsig.XMLSignatureFactory;
import javax.xml.crypto.dsig.dom.DOMValidateContext;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

/** Functional validation with the JDK XML signature implementation, not a trust claim. */
public final class VemmVerifySignature {
    private static String hash(byte[] bytes) throws Exception {
        StringBuilder text = new StringBuilder();
        for (byte value : MessageDigest.getInstance("SHA-256").digest(bytes)) {
            text.append(String.format("%02x", value & 255));
        }
        return text.toString();
    }

    public static void main(String[] args) throws Exception {
        Path root = Paths.get(args[0]).toRealPath();
        Path sdk = Paths.get(args[1]);
        String expectedAuthor = args[2];
        String version = args.length >= 4 ? args[3] : "old";
        boolean household = "private".equals(version);
        int expectedDeviceCount = household && args.length == 5 ? Integer.parseInt(args[4]) : 2;
        if (household && expectedDeviceCount != 1 && expectedDeviceCount != 2) {
            throw new IllegalArgumentException("Expected one-device MU or two-device modern distributor scope");
        }
        if (!"old".equals(version) && !"new".equals(version) && !household) {
            throw new IllegalArgumentException("Expected SDK distributor version");
        }
        String suffix = "new".equals(version) ? "-new" : "";
        String distributorFingerprint;
        String distributorCAFingerprint;
        if (household) {
            distributorFingerprint = new java.io.BufferedReader(
                new java.io.InputStreamReader(System.in, java.nio.charset.StandardCharsets.UTF_8)).readLine();
            if (distributorFingerprint == null || !distributorFingerprint.matches("[0-9a-f]{64}")) {
                throw new IllegalArgumentException("Private distributor identity input missing");
            }
            distributorCAFingerprint =
                "bf18859eb024cc1d63f008dcddd643077b0de53e958f35993ff0088d1a1d31ae";
        } else {
            KeyStore stock = KeyStore.getInstance("PKCS12");
            try (java.io.InputStream input = Files.newInputStream(sdk.resolve(
                "tools/certificate-generator/certificates/distributor/tizen-distributor-signer"
                    + suffix + ".p12"))) {
                stock.load(input, "tizenpkcs12passfordsigner".toCharArray());
            }
            distributorFingerprint = hash(stock.getCertificate(stock.aliases().nextElement()).getEncoded());
            try (java.io.InputStream input = Files.newInputStream(sdk.resolve(
                "tools/certificate-generator/certificates/distributor/tizen-distributor-ca"
                    + suffix + ".cer"))) {
                distributorCAFingerprint = hash(CertificateFactory.getInstance("X.509")
                    .generateCertificate(input).getEncoded());
            }
        }
        // The signed widget has 64 product references, above the JDK's document default.
        // Keep the remaining secure-validation policy and all algorithm restrictions.
        String policy = Security.getProperty("jdk.xml.dsig.secureValidationPolicy");
        if (policy != null) {
            Security.setProperty("jdk.xml.dsig.secureValidationPolicy",
                policy.replaceAll("maxReferences\\s+\\d+", "maxReferences 100"));
        }
        XMLSignatureFactory signatures = XMLSignatureFactory.getInstance("DOM");
        Set<String> productFiles = new HashSet<String>();
        try (java.util.stream.Stream<Path> files = Files.walk(root)) {
            files.filter(Files::isRegularFile).forEach(path -> {
                String name = root.relativize(path).toString().replace('\\', '/');
                if (!name.equals("author-signature.xml") && !name.equals("signature1.xml")) {
                    productFiles.add(name);
                }
            });
        }
        for (String filename : new String[] {"author-signature.xml", "signature1.xml"}) {
            DocumentBuilderFactory parser = DocumentBuilderFactory.newInstance();
            parser.setNamespaceAware(true);
            parser.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            parser.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            Document document = parser.newDocumentBuilder().parse(root.resolve(filename).toFile());
            if (household) {
                NodeList roles = document.getElementsByTagNameNS(
                    "http://www.w3.org/2009/xmldsig-properties", "Role");
                String expectedRole = "http://www.w3.org/ns/widgets-digsig#role-"
                    + (filename.equals("author-signature.xml") ? "author" : "distributor");
                if (roles.getLength() != 1
                        || !expectedRole.equals(((Element) roles.item(0)).getAttribute("URI"))) {
                    throw new SecurityException("Unexpected widget signature role");
                }
            }
            NodeList certificates = document.getElementsByTagNameNS(XMLSignature.XMLNS, "X509Certificate");
            if (certificates.getLength() == 0) {
                throw new SecurityException("Embedded public certificate missing");
            }
            X509Certificate leaf = (X509Certificate) CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(Base64.getMimeDecoder()
                    .decode(certificates.item(0).getTextContent())));
            for (int i = 0; i < certificates.getLength(); i++) {
                X509Certificate certificate = (X509Certificate)
                    CertificateFactory.getInstance("X.509").generateCertificate(
                        new ByteArrayInputStream(Base64.getMimeDecoder()
                            .decode(certificates.item(i).getTextContent())));
                certificate.checkValidity();
                if (i + 1 < certificates.getLength()) {
                    X509Certificate issuer = (X509Certificate)
                        CertificateFactory.getInstance("X.509").generateCertificate(
                            new ByteArrayInputStream(Base64.getMimeDecoder()
                                .decode(certificates.item(i + 1).getTextContent())));
                    if (!certificate.getIssuerX500Principal().equals(issuer.getSubjectX500Principal())) {
                        throw new SecurityException("Embedded issuer order mismatch");
                    }
                    certificate.verify(issuer.getPublicKey());
                }
            }
            String fingerprint = hash(leaf.getEncoded());
            if (!fingerprint.equals(filename.equals("author-signature.xml")
                    ? expectedAuthor : distributorFingerprint)) {
                throw new SecurityException("Unexpected author or SDK distributor public identity");
            }
            if (filename.equals("author-signature.xml")) {
                if (!(leaf.getPublicKey() instanceof java.security.interfaces.RSAKey)) {
                    throw new SecurityException("Unexpected author public-key type");
                }
                int bits = ((java.security.interfaces.RSAKey) leaf.getPublicKey())
                    .getModulus().bitLength();
                if (bits < 2048 || leaf.getBasicConstraints() >= 0) {
                    throw new SecurityException("Author key size or end-entity role does not meet policy");
                }
                boolean[] usage = leaf.getKeyUsage();
                if (usage != null && !usage[0]) {
                    throw new SecurityException("Author certificate does not permit digital signatures");
                }
                if (certificates.getLength() < 2) {
                    throw new SecurityException("Samsung author issuer missing");
                }
                X509Certificate authorIssuer = (X509Certificate)
                    CertificateFactory.getInstance("X.509").generateCertificate(
                        new ByteArrayInputStream(Base64.getMimeDecoder()
                            .decode(certificates.item(1).getTextContent())));
                if (authorIssuer.getBasicConstraints() < 0
                        || !hash(authorIssuer.getEncoded()).equals(
                            "5079196a1c32872a8bce74523fc12ad3557e2d87c56fafba7c6d09dced13b710")) {
                    throw new SecurityException("Unexpected Samsung VD Author CA or issuer role");
                }
                System.out.println("author-key-bits=" + bits
                    + " author-valid-until=" + leaf.getNotAfter().toInstant());
            }
            if (filename.equals("signature1.xml")) {
                boolean caMatched = false;
                for (int i = 1; i < certificates.getLength(); i++) {
                    X509Certificate certificate = (X509Certificate)
                        CertificateFactory.getInstance("X.509").generateCertificate(
                            new ByteArrayInputStream(Base64.getMimeDecoder()
                                .decode(certificates.item(i).getTextContent())));
                    if (hash(certificate.getEncoded()).equals(distributorCAFingerprint)) {
                        if (certificate.getBasicConstraints() < 0) {
                            throw new SecurityException("Distributor issuer is not a CA");
                        }
                        caMatched = true;
                    }
                }
                if (!caMatched) {
                    throw new SecurityException("SDK distributor CA missing from public chain");
                }
                if (household) {
                    if (!(leaf.getPublicKey() instanceof java.security.interfaces.RSAKey)
                            || ((java.security.interfaces.RSAKey) leaf.getPublicKey())
                                .getModulus().bitLength() < 2048
                            || leaf.getBasicConstraints() >= 0) {
                        throw new SecurityException("Private distributor key or end-entity role invalid");
                    }
                    boolean[] usage = leaf.getKeyUsage();
                    if (usage != null && !usage[0]) {
                        throw new SecurityException("Private distributor does not permit signatures");
                    }
                    Set<String> devices = new HashSet<String>();
                    int count = 0;
                    java.util.Collection<java.util.List<?>> names = leaf.getSubjectAlternativeNames();
                    if (names != null) {
                        for (java.util.List<?> name : names) {
                            if (Integer.valueOf(6).equals(name.get(0))
                                    && name.get(1) instanceof String
                                    && ((String) name.get(1)).startsWith("URN:tizen:deviceid=")) {
                                devices.add((String) name.get(1));
                                count++;
                            }
                        }
                    }
                    if (count != expectedDeviceCount || devices.size() != expectedDeviceCount) {
                        throw new SecurityException("Private distributor device bindings differ from selected scope");
                    }
                    System.out.println("private-distributor-device-count=" + expectedDeviceCount
                        + " pinned-identity=true");
                }
            }
            DOMValidateContext context = new DOMValidateContext(
                leaf.getPublicKey(), document.getDocumentElement());
            context.setProperty("org.jcp.xml.dsig.secureValidation", Boolean.TRUE);
            Set<String> identifiers = new HashSet<String>();
            NodeList elements = document.getElementsByTagName("*");
            for (int i = 0; i < elements.getLength(); i++) {
                Element element = (Element) elements.item(i);
                if (element.hasAttribute("Id")) {
                    if (!identifiers.add(element.getAttribute("Id"))) {
                        throw new SecurityException("Duplicate XML identifier");
                    }
                    context.setIdAttributeNS(element, null, "Id");
                }
            }
            Set<String> covered = new HashSet<String>();
            context.setURIDereferencer((reference, cryptoContext) -> {
                String uri = reference.getURI();
                if (uri.startsWith("#")) {
                    return signatures.getURIDereferencer().dereference(reference, cryptoContext);
                }
                try {
                    Path path = root.resolve(java.net.URLDecoder.decode(uri, "UTF-8")).normalize();
                    if (!path.startsWith(root) || Files.isSymbolicLink(path)
                            || !Files.isRegularFile(path)
                            || !covered.add(root.relativize(path).toString().replace('\\', '/'))) {
                        throw new SecurityException("Invalid or duplicate payload reference");
                    }
                    return new OctetStreamData(Files.newInputStream(path));
                } catch (Exception failure) {
                    throw new URIReferenceException("Invalid widget reference", failure);
                }
            });
            XMLSignature signature = signatures.unmarshalXMLSignature(context);
            if (!signature.validate(context)) {
                throw new SecurityException("Widget signature or referenced digest invalid");
            }
            Set<String> expected = new HashSet<String>(productFiles);
            if (filename.equals("signature1.xml")) {
                expected.add("author-signature.xml");
            }
            if (!covered.equals(expected)) {
                throw new SecurityException("Incomplete signed product coverage");
            }
            System.out.println(filename + " public-sha256=" + fingerprint
                + " valid=true referenced-files=" + covered.size());
        }
        System.out.println("Scope: signatures, references, issuer links and current dates;"
            + " not device root trust or production identity eligibility");
    }
}
