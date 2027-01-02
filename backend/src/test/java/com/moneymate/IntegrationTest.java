package com.moneymate;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.upokecenter.cbor.CBORObject;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.util.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.mockito.ArgumentCaptor;
import static org.mockito.Mockito.*;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@SpringBootTest(properties = {"spring.mail.host=localhost", "moneymate.reset-from=MoneyMate <test@example.invalid>"})
@AutoConfigureMockMvc(
    print = org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint.NONE)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class IntegrationTest {
  static final EmbeddedPostgres postgres;

  static {
    try {
      postgres = EmbeddedPostgres.builder().setPort(0).start();
    } catch (Exception e) {
      throw new ExceptionInInitializerError(e);
    }
  }

  @DynamicPropertySource
  static void database(DynamicPropertyRegistry r) {
    r.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
    r.add("spring.datasource.username", () -> "postgres");
    r.add("spring.datasource.password", () -> "");
  }

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired Auth auth;
  @Autowired Records records;
  @MockitoBean JavaMailSender mailSender;
  Auth.Session a, b, c;

  @BeforeAll
  void users() {
    a = auth.register(new Auth.Credentials("alice@test.invalid", "A-long-test-password!", "Alice"));
    b = auth.register(new Auth.Credentials("bob@test.invalid", "A-long-test-password!", "Bob"));
    c =
        auth.register(
            new Auth.Credentials("charlie@test.invalid", "A-long-test-password!", "Charlie"));
  }

  ObjectNode body(Object... args) {
    ObjectNode n = json.createObjectNode();
    for (int i = 0; i < args.length; i += 2)
      n.set(args[i].toString(), json.valueToTree(args[i + 1]));
    return n;
  }

  Records.Operation op(String kind, UUID id, UUID trip, long version, ObjectNode body) {
    return new Records.Operation(UUID.randomUUID(), id, kind, trip, version, false, body);
  }

  @Test
  void sharedPlansAndTicketsRespectMembershipVersionsAndRetries() throws Exception {
    UUID[] t = trip();
    UUID plan = UUID.randomUUID(), file = UUID.randomUUID();
    ObjectNode detail = body("title", "Train to Goa", "planType", "TRAVEL", "status", "Booked",
        "date", "2027-01-03", "time", "23:15", "endDate", "2027-01-04", "endTime", "07:30",
        "service", "Konkan train", "location", "Mumbai", "destination", "Madgaon",
        "bookingUrl", "https://example.com/ticket", "notes", "Meet at the station");
    var create = op("plan", plan, t[0], 0, detail);
    postJson("/sync", create, b, 403);
    var saved = postJson("/sync", create, a, 200);
    assertEquals(saved, postJson("/sync", create, a, 200));
    assertFalse(sync(b).toString().contains(plan.toString()));
    postJson("/invitations/join", body("token", invite(t)), b, 200);
    assertTrue(sync(b).toString().contains(plan.toString()));
    detail.put("notes", "Bob added the platform");
    postJson("/sync", op("plan", plan, t[0], 1, detail), b, 200);
    postJson("/sync", op("plan", plan, t[0], 1, detail), a, 409);
    String path = "/api/trips/" + t[0] + "/plans/" + plan + "/files";
    byte[] pdf = "%PDF-1.4\nTest ticket\n%%EOF".getBytes(StandardCharsets.US_ASCII);
    mvc.perform(post(path + "/" + file).param("name", "ticket.pdf").contentType("application/octet-stream").content(pdf)).andExpect(status().isUnauthorized());
    mvc.perform(post(path + "/" + file).param("name", "ticket.pdf").header("Authorization", "Bearer " + c.token()).contentType("application/octet-stream").content(pdf)).andExpect(status().isForbidden());
    for (int i=0;i<2;i++)
      mvc.perform(post(path + "/" + file).param("name", "ticket.pdf").header("Authorization", "Bearer " + b.token()).contentType("application/octet-stream").content(pdf)).andExpect(status().isOk());
    var listed = mvc.perform(get(path).header("Authorization", "Bearer " + a.token())).andExpect(status().isOk()).andReturn();
    assertEquals(1, json.readTree(listed.getResponse().getContentAsString()).size());
    mvc.perform(get(path + "/" + file).header("Authorization", "Bearer " + a.token()))
        .andExpect(status().isOk()).andExpect(content().bytes(pdf))
        .andExpect(header().string("Cache-Control", "no-store"))
        .andExpect(header().string("Content-Type", "application/octet-stream"));
    assertFalse(sync(a).toString().contains("Test ticket"));
    assertEquals(file.toString(), sync(b).path("attachments").findValuesAsText("id").stream().filter(id -> id.equals(file.toString())).findFirst().orElseThrow());
    assertFalse(sync(c).path("attachments").toString().contains(file.toString()));
    mvc.perform(post(path + "/" + file).param("name", "changed.pdf").header("Authorization", "Bearer " + a.token()).contentType("application/octet-stream").content(pdf)).andExpect(status().isConflict());
    mvc.perform(get(path + "/" + file).header("Authorization", "Bearer " + c.token())).andExpect(status().isForbidden());
    mvc.perform(delete("/api/trips/" + t[0] + "/members/" + b.user().id()).header("Authorization", "Bearer " + a.token())).andExpect(status().isOk());
    mvc.perform(get(path).header("Authorization", "Bearer " + b.token())).andExpect(status().isForbidden());
    assertFalse(sync(b).path("attachments").toString().contains(file.toString()));
    mvc.perform(get(path + "/" + file).header("Authorization", "Bearer " + b.token())).andExpect(status().isForbidden());
    postJson("/sync", create, b, 403);
    postJson("/sync", new Records.Operation(UUID.randomUUID(), plan,"plan",t[0],2,true,detail),a,200);
    mvc.perform(get(path + "/" + file).header("Authorization", "Bearer " + a.token())).andExpect(status().isNotFound());
    assertEquals(0, records.database().queryForObject("select count(*) from trip_attachment where id=? and content is not null", Integer.class,file));
    assertFalse(sync(a).path("attachments").toString().contains(file.toString()));
    postJson("/sync", op("plan",plan,t[0],3,detail),a,409);
  }

  @Test
  void plansValidateDatesLinksAndTicketFileBoundaries() throws Exception {
    UUID[] t = trip(); UUID plan = UUID.randomUUID();
    ObjectNode detail = body("title","Hotel","planType","STAY","status","Planned","date","2027-01-05","endDate","2027-01-04");
    postJson("/sync",op("plan",plan,t[0],0,detail),a,400);
    detail.put("endDate","2027-01-05").put("time","25:30");
    postJson("/sync",op("plan",plan,t[0],0,detail),a,400);
    detail.put("time","09:00").put("bookingUrl","javascript:alert(1)");
    postJson("/sync",op("plan",plan,t[0],0,detail),a,400);
    detail.put("bookingUrl","https://user:secret@example.com");
    postJson("/sync",op("plan",plan,t[0],0,detail),a,400);
    detail.put("bookingUrl","");
    postJson("/sync",op("plan",plan,null,0,detail),a,400);
    postJson("/sync",op("plan",plan,t[0],0,detail),a,200);
    String path = "/api/trips/"+t[0]+"/plans/"+plan+"/files/";
    byte[] pdf = "%PDF-1.4\nTest\n%%EOF".getBytes(StandardCharsets.US_ASCII);
    for (String name : List.of("../ticket.pdf","ticket.html"))
      mvc.perform(post(path+UUID.randomUUID()).param("name",name).header("Authorization","Bearer "+a.token()).contentType("application/octet-stream").content(pdf)).andExpect(status().isBadRequest());
    mvc.perform(post(path+UUID.randomUUID()).param("name","ticket.pdf").header("Authorization","Bearer "+a.token()).contentType("application/octet-stream").content("<html>bad</html>")).andExpect(status().isBadRequest());
    mvc.perform(post(path+UUID.randomUUID()).param("name","ticket.pdf").header("Authorization","Bearer "+a.token()).contentType("application/octet-stream").content(new byte[TripAttachments.MAX_BYTES+1])).andExpect(status().isPayloadTooLarge());
    UUID file=UUID.randomUUID();
    mvc.perform(post(path+file).param("name","ticket.pdf").header("Authorization","Bearer "+a.token()).contentType("application/octet-stream").content(pdf)).andExpect(status().isOk());
    for(int i=0;i<2;i++) mvc.perform(delete(path+file).header("Authorization","Bearer "+a.token())).andExpect(status().isOk());
    mvc.perform(post(path+file).param("name","ticket.pdf").header("Authorization","Bearer "+a.token()).contentType("application/octet-stream").content(pdf)).andExpect(status().isConflict());
    mvc.perform(get(path+file).header("Authorization","Bearer "+a.token())).andExpect(status().isNotFound());
  }

  @Test
  void emailedPasswordResetIsSingleUseAndRevokesSessions() throws Exception {
    var account = auth.register(new Auth.Credentials("reset-user@test.invalid", "Original-long-password!", "Reset User"));
    var unknown = postJson("/auth/password-reset/request", body("email", "missing@test.invalid"), null, 200);
    var known = postJson("/auth/password-reset/request", body("email", "reset-user@test.invalid"), null, 200);
    assertEquals(unknown.path("message").asText(), known.path("message").asText());
    ArgumentCaptor<SimpleMailMessage> captured = ArgumentCaptor.forClass(SimpleMailMessage.class);
    verify(mailSender, times(1)).send(captured.capture());
    String message = captured.getValue().getText();
    String token = message.substring(message.indexOf("token=") + 6).split("\\s")[0];
    assertEquals(43, token.length());
    records.database().update("update password_reset set expires_at=now()-interval '1 second' where user_id=?", account.user().id());
    postJson("/auth/password-reset/confirm", body("token", token, "password", "Replacement-password!"), null, 400);
    postJson("/auth/password-reset/request", body("email", "reset-user@test.invalid"), null, 200);
    verify(mailSender, times(2)).send(captured.capture());
    message = captured.getAllValues().getLast().getText();
    token = message.substring(message.indexOf("token=") + 6).split("\\s")[0];
    postJson("/auth/password-reset/confirm", body("token", token + "x", "password", "Replacement-password!"), null, 400);
    postJson("/auth/password-reset/confirm", body("token", token, "password", "short7!"), null, 400);
    postJson("/auth/password-reset/confirm", body("token", token, "password", "NewPass8"), null, 200);
    postJson("/auth/password-reset/confirm", body("token", token, "password", "Another-long-password!"), null, 400);
    mvc.perform(get("/api/me").header("Authorization", "Bearer " + account.token())).andExpect(status().isUnauthorized());
    postJson("/auth/login", body("email", "reset-user@test.invalid", "password", "Original-long-password!"), null, 401);
    postJson("/auth/login", body("email", "reset-user@test.invalid", "password", "NewPass8"), null, 200);
  }

  @Test
  void eightCharacterPasswordAndPersistentRateLimit() throws Exception {
    String email = "eight-" + UUID.randomUUID() + "@test.invalid";
    postJson("/auth/register", body("email", email, "password", "short7!", "name", "Eight"), null, 400);
    postJson("/auth/register", body("email", email, "password", "NewPass8", "name", "Eight"), null, 200);
    postJson("/auth/login", body("email", email, "password", "NewPass8"), null, 200);

    String bucket = "durable:" + UUID.randomUUID();
    auth.throttle(bucket, 2);
    auth.throttle(bucket, 2);
    assertThrows(ApiError.class, () -> new Auth(records.database()).throttle(bucket, 2));
    records.database().update("update auth_rate_limit set window_start=now()-interval '2 minutes' where bucket_hash=?", Auth.hash(bucket));
    new Auth(records.database()).throttle(bucket, 2);
  }

  JsonNode postJson(String path, Object body, Auth.Session session, int status) throws Exception {
    var req =
        post("/api" + path).contentType("application/json").content(json.writeValueAsBytes(body));
    if (session != null) req.header("Authorization", "Bearer " + session.token());
    MvcResult result = mvc.perform(req).andExpect(status().is(status)).andReturn();
    return json.readTree(result.getResponse().getContentAsString());
  }

  JsonNode postOrigin(String path, Object body, Auth.Session session, int expected) throws Exception {
    var request = post("/api" + path).contentType("application/json").header("Origin", "https://sarvesh1barve.github.io")
        .content(json.writeValueAsBytes(body));
    if (session != null) request.header("Authorization", "Bearer " + session.token());
    var result = mvc.perform(request).andReturn();
    if (result.getResponse().getStatus() != expected)
      throw new AssertionError(path + " returned " + result.getResponse().getStatus() + ": " + result.getResponse().getContentAsString() + " / " + result.getResolvedException());
    return json.readTree(result.getResponse().getContentAsString());
  }

  static String b64(byte[] bytes) { return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes); }
  static byte[] sha(byte[] bytes) { try { return MessageDigest.getInstance("SHA-256").digest(bytes); } catch (GeneralSecurityException e) { throw new IllegalStateException(e); } }

  @Test
  void generalInvitationCreatesParticipantAndGrantsOnlyThatTrip() throws Exception {
    UUID[] first = trip(), second = trip();
    int prior = records.database().queryForObject("select count(*) from record where trip_id=? and kind='participant'", Integer.class, first[0]);
    String token = postJson("/trips/" + first[0] + "/invitations", body("participantId", null), a, 200).path("token").asText();
    postJson("/invitations/join", body("token", token), c, 200);
    assertEquals(prior + 1, records.database().queryForObject("select count(*) from record where trip_id=? and kind='participant'", Integer.class, first[0]));
    assertTrue(sync(c).toString().contains(first[0].toString()));
    assertFalse(sync(c).toString().contains(second[0].toString()));
    postJson("/invitations/join", body("token", token), c, 200);
    postJson("/invitations/join", body("token", token), b, 400);
    mvc.perform(delete("/api/trips/" + first[0] + "/members/" + c.user().id()).header("Authorization", "Bearer " + a.token()))
       .andExpect(status().isOk());
    assertFalse(sync(c).toString().contains(first[0].toString()));
    postJson("/invitations/join", body("token", token), c, 400);
  }

  @Test
  void rememberedDeviceUsesSignedSingleUseChallengesAndCanBeRevoked() throws Exception {
    Auth.Session fresh = auth.login(new Auth.Credentials("alice@test.invalid", "A-long-test-password!", "Alice"));
    var generator = KeyPairGenerator.getInstance("EC"); generator.initialize(new ECGenParameterSpec("secp256r1"));
    var key = generator.generateKeyPair(); UUID id = UUID.randomUUID();
    postOrigin("/auth/devices", body("id", id, "publicKey", b64(key.getPublic().getEncoded()), "name", "Test phone"), fresh, 200);
    var challenge = postOrigin("/auth/device/challenge", body("deviceId", id), null, 200);
    var signer = Signature.getInstance("SHA256withECDSAinP1363Format"); signer.initSign(key.getPrivate());
    signer.update(challenge.path("challenge").asText().getBytes(StandardCharsets.UTF_8));
    var proof = body("deviceId", id, "challengeId", challenge.path("challengeId").asText(), "signature", b64(signer.sign()));
    var session = postOrigin("/auth/device/verify", proof, null, 200);
    assertEquals(a.user().id().toString(), session.path("user").path("id").asText());
    postOrigin("/auth/device/verify", proof, null, 401);
    postOrigin("/auth/passkeys/options", body(), new Auth.Session(session.path("token").asText(), a.user(), java.time.Instant.now()), 403);
    mvc.perform(delete("/api/auth/devices/" + id).header("Authorization", "Bearer " + fresh.token()))
      .andExpect(status().isOk());
    postOrigin("/auth/device/challenge", body("deviceId", id), null, 401);
    mvc.perform(get("/api/me").header("Authorization", "Bearer " + session.path("token").asText()))
      .andExpect(status().isUnauthorized());
  }

  @Test
  void passkeyCeremoniesRequireVerifiedDeviceAndRejectReplay() throws Exception {
    Auth.Session fresh = auth.login(new Auth.Credentials("alice@test.invalid", "A-long-test-password!", "Alice"));
    var generator = KeyPairGenerator.getInstance("EC"); generator.initialize(new ECGenParameterSpec("secp256r1"));
    var key = generator.generateKeyPair();
    var registration = postOrigin("/auth/passkeys/options", body(), fresh, 200);
    String id = b64(sha(UUID.randomUUID().toString().getBytes(StandardCharsets.UTF_8)));
    var ec = (ECPublicKey) key.getPublic();
    byte[] x = Arrays.copyOfRange(ec.getW().getAffineX().toByteArray(), Math.max(0, ec.getW().getAffineX().toByteArray().length-32), ec.getW().getAffineX().toByteArray().length);
    byte[] y = Arrays.copyOfRange(ec.getW().getAffineY().toByteArray(), Math.max(0, ec.getW().getAffineY().toByteArray().length-32), ec.getW().getAffineY().toByteArray().length);
    CBORObject cose = CBORObject.NewMap().Add(1,2).Add(3,-7).Add(-1,1).Add(-2,x).Add(-3,y);
    byte[] rp = sha("sarvesh1barve.github.io".getBytes(StandardCharsets.UTF_8));
    var authData = ByteBuffer.allocate(32+1+4+16+2+32+cose.EncodeToBytes().length);
    authData.put(rp).put((byte)0x45).putInt(0).put(new byte[16]).putShort((short)32).put(Base64.getUrlDecoder().decode(id)).put(cose.EncodeToBytes());
    byte[] client = json.writeValueAsBytes(body("type", "webauthn.create", "challenge", registration.path("options").path("publicKey").path("challenge").asText(), "origin", "https://sarvesh1barve.github.io", "crossOrigin", false));
    byte[] attestation = CBORObject.NewMap().Add("fmt", "none").Add("attStmt", CBORObject.NewMap()).Add("authData", authData.array()).EncodeToBytes();
    var credential = body("id", id, "rawId", id, "type", "public-key", "response", body("clientDataJSON", b64(client), "attestationObject", b64(attestation), "transports", List.of("internal")), "clientExtensionResults", body());
    postOrigin("/auth/passkeys", body("challengeId", registration.path("challengeId").asText(), "credential", credential, "name", "Test biometric"), fresh, 200);
    var login = postOrigin("/auth/passkey/options", body(), null, 200);
    byte[] data = ByteBuffer.allocate(37).put(rp).put((byte)0x05).putInt(1).array();
    byte[] loginClient = json.writeValueAsBytes(body("type", "webauthn.get", "challenge", login.path("options").path("publicKey").path("challenge").asText(), "origin", "https://sarvesh1barve.github.io", "crossOrigin", false));
    var signer = Signature.getInstance("SHA256withECDSA"); signer.initSign(key.getPrivate());
    signer.update(data); signer.update(sha(loginClient));
    var assertion = body("id", id, "rawId", id, "type", "public-key", "response", body("clientDataJSON", b64(loginClient), "authenticatorData", b64(data), "signature", b64(signer.sign()), "userHandle", b64(a.user().id().toString().getBytes(StandardCharsets.UTF_8))), "clientExtensionResults", body());
    var proof = body("challengeId", login.path("challengeId").asText(), "credential", assertion);
    assertEquals(a.user().id().toString(), postOrigin("/auth/passkey/verify", proof, null, 200).path("user").path("id").asText());
    postOrigin("/auth/passkey/verify", proof, null, 401);
    mvc.perform(delete("/api/auth/passkeys/"+id).header("Authorization", "Bearer "+fresh.token())).andExpect(status().isOk());
    var another = postOrigin("/auth/passkey/options", body(), null, 200);
    postOrigin("/auth/passkey/verify", body("challengeId", another.path("challengeId").asText(), "credential", assertion), null, 401);
  }

  JsonNode sync(Auth.Session session) throws Exception {
    return json.readTree(
        mvc.perform(get("/api/sync").header("Authorization", "Bearer " + session.token()))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString());
  }

  UUID[] trip() throws Exception {
    UUID id = UUID.randomUUID(), owner = UUID.randomUUID(), guest = UUID.randomUUID();
    postJson(
        "/sync",
        op(
            "trip",
            id,
            null,
            0,
            body(
                "name",
                "Weekend",
                "currency",
                "INR",
                "groupType",
                "Trip",
                "ownerParticipantId",
                owner,
                "ownerName",
                "Alice")),
        a,
        200);
    postJson("/sync", op("participant", guest, id, 0, body("name", "Bob")), a, 200);
    return new UUID[] {id, owner, guest};
  }

  String invite(UUID[] trip) throws Exception {
    return postJson("/trips/" + trip[0] + "/invitations", body("participantId", trip[2]), a, 200)
        .path("token")
        .asText();
  }

  Records.Operation expense(UUID[] trip, UUID payer, long amount) {
    return op(
        "expense",
        UUID.randomUUID(),
        trip[0],
        0,
        body(
            "description",
            "Dinner",
            "date",
            "2026-10-01",
            "currency",
            "INR",
            "amount",
            amount,
            "payerId",
            payer,
            "method",
            "EQUAL",
            "parts",
            List.of(
                body("participantId", trip[1], "value", 1),
                body("participantId", trip[2], "value", 1))));
  }

  @Test
  void expenseCreationTimeSurvivesEditsAndIsReturnedInSnapshots() throws Exception {
    UUID[] t = trip();
    var initial = expense(t, t[1], 10000);
    var created = postJson("/sync", initial, a, 200);
    String createdAt = created.path("createdAt").asText();
    assertFalse(createdAt.isBlank());
    var changed = initial.body().deepCopy().put("description", "Dinner corrected");
    var edited = postJson("/sync", op("expense", initial.id(), t[0], 1, changed), a, 200);
    assertEquals(createdAt, edited.path("createdAt").asText());
    assertEquals(createdAt, records.find(initial.id()).createdAt());
    boolean found = false;
    for (JsonNode record : sync(a).path("records"))
      if (record.path("id").asText().equals(initial.id().toString())) {
        assertEquals(createdAt, record.path("createdAt").asText());
        found = true;
      }
    assertTrue(found);
  }

  @Test
  void authenticationAndCors() throws Exception {
    mvc.perform(get("/api/sync")).andExpect(status().isUnauthorized());
    mvc.perform(get("/api/me").header("Authorization", "Bearer " + a.token()))
        .andExpect(jsonPath("$.id").value(a.user().id().toString()));
    postJson(
        "/auth/login",
        body("email", "alice@test.invalid", "password", "Wrong-long-password"),
        null,
        401);
    mvc.perform(
            options("/api/sync")
                .header("Origin", "https://evil.invalid")
                .header("Access-Control-Request-Method", "POST"))
        .andExpect(status().isForbidden());
    mvc.perform(
            options("/api/sync")
                .header("Origin", "https://sarvesh1barve.github.io")
                .header("Access-Control-Request-Method", "POST"))
        .andExpect(status().isOk())
        .andExpect(
            header().string("Access-Control-Allow-Origin", "https://sarvesh1barve.github.io"));
    var login =
        postJson(
            "/auth/login",
            body("email", "bob@test.invalid", "password", "A-long-test-password!"),
            null,
            200);
    var token = login.path("token").asText();
    mvc.perform(
            post("/api/auth/logout")
                .header("Authorization", "Bearer " + token)
                .contentType("application/json")
                .content("{}"))
        .andExpect(status().isOk());
    mvc.perform(get("/api/me").header("Authorization", "Bearer " + token))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void personalRecordsArePrivateAndPersistent() throws Exception {
    UUID account = UUID.randomUUID();
    var create =
        op(
            "account",
            account,
            null,
            0,
            body("name", "Private bank", "currency", "INR", "openingBalance", 10000));
    postJson("/sync", create, a, 200);
    assertTrue(sync(a).toString().contains(account.toString()));
    assertFalse(sync(b).toString().contains(account.toString()));
    postJson(
        "/sync",
        op(
            "account",
            account,
            null,
            1,
            body("name", "Stolen", "currency", "INR", "openingBalance", 0)),
        b,
        403);
    assertEquals("Private bank", records.find(account).body().path("name").asText());
    var tx =
        op(
            "transaction",
            UUID.randomUUID(),
            null,
            0,
            body(
                "description",
                "Unauthorized account",
                "amount",
                10,
                "type",
                "EXPENSE",
                "date",
                "2026-10-01",
                "currency",
                "INR",
                "accountId",
                account));
    postJson("/sync", tx, b, 400);
  }

  @Test
  void invitesAreSingleUseAndMembershipControlsAllTripWrites() throws Exception {
    UUID[] t = trip();
    var expense = expense(t, t[1], 10001);
    postJson("/sync", expense, b, 403);
    assertFalse(sync(b).toString().contains(t[0].toString()));
    String token = invite(t);
    postJson("/invitations/join", body("token", token), b, 200);
    postJson("/invitations/join", body("token", token), c, 400);
    JsonNode written = postJson("/sync", expense, a, 200);
    assertEquals(
        10001,
        written.path("body").path("allocations").findValues("amount").stream()
            .mapToLong(JsonNode::asLong)
            .sum());
    postJson("/sync", expense(t, t[2], 3000), b, 200);
    assertTrue(sync(b).toString().contains(expense.id().toString()));
    assertTrue(sync(a).toString().contains(t[2].toString()));
    postJson(
        "/sync",
        op("participant", UUID.randomUUID(), t[0], 0, body("name", "Unlinked guest")),
        b,
        200);
    mvc.perform(
            delete("/api/trips/" + t[0] + "/members/" + b.user().id())
                .header("Authorization", "Bearer " + a.token()))
        .andExpect(status().isOk());
    assertFalse(sync(b).toString().contains(t[0].toString()));
    postJson("/sync", expense, b, 403);
    postJson("/sync", expense(t, t[2], 1), b, 403);
    assertFalse(sync(c).toString().contains(t[0].toString()));
  }

  @Test
  void fundContributionsRequireOwnerAndGroupSizeIsChecked() throws Exception {
    var t = trip();
    postJson("/invitations/join", body("token", invite(t)), b, 200);
    var payment = op("settlement", UUID.randomUUID(), t[0], 0,
        body("from", t[2], "to", t[0], "amount", 700, "currency", "INR", "status", "Confirmed"));
    postJson("/sync", payment, b, 400);
    postJson("/sync", payment, a, 200);
    postJson("/sync", op("participant", t[1], t[0], 1, body("name", "Alice", "guests", 5)), a, 200);
    var dinner = body("description", "Dinner", "date", "2026-10-01", "currency", "INR",
        "amount", 700, "payerId", t[0], "holderId", t[1], "method", "GROUP", "parts",
        List.of(body("participantId", t[1], "value", 6), body("participantId", t[2], "value", 1)));
    var result = postJson("/sync", op("expense", UUID.randomUUID(), t[0], 0, dinner), b, 200);
    assertEquals(6, result.path("body").path("parts").get(0).path("headcount").asInt());
    assertTrue(result.path("body").path("allocations").findValues("amount").stream().anyMatch(n -> n.asLong() == 600));
    var tripBody = (ObjectNode) records.find(t[0]).body().deepCopy();
    tripBody.put("fundRate", 100);
    tripBody.putObject("targets").put(t[2].toString(), 500);
    var handover = body("from", t[1], "to", t[2], "date", "2026-10-02", "amount", 1);
    tripBody.putArray("moves").add(handover);
    postJson("/sync", op("trip", t[0], null, 1, tripBody), a, 400);
    var topup = body("from",t[1],"to",t[0],"amount",500,"status","Confirmed","currency","INR");
    postJson("/sync", op("settlement", UUID.randomUUID(), t[0], 0, topup), a, 200);
    postJson("/sync", op("trip", t[0], null, 1, tripBody), b, 403);
    postJson("/sync", op("trip", t[0], null, 1, tripBody), a, 200);
    var changed = tripBody.deepCopy();
    changed.putArray("moves");
    postJson("/sync", op("trip", t[0], null, 2, changed), a, 400);
    ((ObjectNode)dinner.path("parts").get(0)).put("value", 5);
    postJson("/sync", op("expense", UUID.randomUUID(), t[0], 0, dinner), b, 400);
  }

  @Test
  void tripMembersManageUnlinkedPeopleWithoutLosingTheirBalances() throws Exception {
    UUID[] trip = trip();
    postJson("/invitations/join", body("token", invite(trip)), b, 200);
    UUID elder = UUID.randomUUID();
    postJson("/sync", op("participant", elder, trip[0], 0, body("name", "Grandmother")), c, 403);
    var created = postJson("/sync", op("participant", elder, trip[0], 0, body("name", "Grandmother")), b, 200);
    assertTrue(created.path("body").path("active").asBoolean());
    var linkedEdit = body("name", "Changed owner", "active", true);
    postJson("/sync", op("participant", trip[1], trip[0], 1, linkedEdit), b, 403);

    UUID expenseId = UUID.randomUUID();
    var dinner = body(
        "description", "Family dinner", "date", "2026-10-01", "currency", "INR",
        "amount", 10000, "payerId", trip[1], "method", "EQUAL", "parts",
        List.of(body("participantId", trip[1], "value", 1),
            body("participantId", trip[2], "value", 1),
            body("participantId", elder, "value", 1)));
    var saved = postJson("/sync", op("expense", expenseId, trip[0], 0, dinner), b, 200);
    assertEquals(10000, saved.path("body").path("allocations").findValues("amount")
        .stream().mapToLong(JsonNode::asLong).sum());

    postJson("/sync", op("participant", elder, trip[0], 1,
        body("name", "Grandmother", "active", false)), b, 200);
    assertFalse(records.find(elder).body().path("active").asBoolean());
    assertTrue(records.net(trip[0]).get(elder) < 0);
    assertTrue(sync(a).toString().contains(elder.toString()));
    postJson("/sync", op("expense", UUID.randomUUID(), trip[0], 0, dinner), a, 400);
    postJson("/trips/" + trip[0] + "/invitations", body("participantId", elder), a, 400);

    dinner.put("description", "Family dinner corrected");
    postJson("/sync", op("expense", expenseId, trip[0], 1, dinner), b, 200);
    postJson("/sync", op("participant", elder, trip[0], 2,
        body("name", "Grandmother", "active", true)), b, 200);
    assertTrue(records.find(elder).body().path("active").asBoolean());
  }

  @Test
  void retriesVersionsAndTombstones() throws Exception {
    UUID id = UUID.randomUUID();
    var first =
        op(
            "account",
            id,
            null,
            0,
            body("name", "Idempotent", "currency", "INR", "openingBalance", 0));
    JsonNode one = postJson("/sync", first, a, 200);
    JsonNode two = postJson("/sync", first, a, 200);
    assertEquals(one, two);
    assertEquals(1, records.find(id).version());
    postJson(
        "/sync",
        new Records.Operation(
            first.operationId(),
            id,
            "account",
            null,
            0,
            false,
            body("name", "Changed retry", "currency", "INR", "openingBalance", 0)),
        a,
        409);
    postJson("/sync", op("account", id, null, 0, first.body()), a, 409);
    postJson(
        "/sync",
        new Records.Operation(UUID.randomUUID(), id, "account", null, 1, true, first.body()),
        a,
        200);
    postJson("/sync", op("account", id, null, 2, first.body()), a, 409);
    assertTrue(records.find(id).deleted());
  }

  @Test
  void familyTransfersUseOnlyTheTripCoordinatorAndPreserveIndividualHistory() throws Exception {
    UUID[] t=trip();
    postJson("/invitations/join",body("token",invite(t)),b,200);
    UUID guest=UUID.randomUUID();
    postJson("/sync",op("participant",guest,t[0],0,body("name","Guest","guests",2)),a,200);
    // Alice is owed 5000, Bob owes 5000. Their family nets to zero.
    postJson("/sync",expense(t,t[1],10000),a,200);
    var previous=body("from",t[2],"to",t[1],"currency","INR","amount",5000,"status","Pending");
    UUID transfer=UUID.randomUUID();
    postJson("/sync",op("settlement",transfer,t[0],0,previous),b,200);
    var initial=(ObjectNode)records.find(t[0]).body().deepCopy();
    var family=body("name","Home","coordinatorId",t[2],"members",List.of(t[1],t[2]));
    var edited=initial.deepCopy();
    edited.putArray("families").add(family);
    postJson("/sync",op("trip",t[0],null,1,edited),b,403);
    postJson("/sync",op("trip",t[0],null,1,edited),a,200);
    assertTrue(records.suggestions(t[0],b.user().id()).isEmpty());
    postJson("/sync",op("settlement",UUID.randomUUID(),t[0],0,previous),a,400);
    postJson("/sync",op("settlement",transfer,t[0],1,previous.deepCopy().put("status","Paid")),b,400);
    postJson("/sync",op("settlement",transfer,t[0],1,previous.deepCopy().put("status","Cancelled")),a,200);
    // A second bill leaves the family owed 3000. Bob personally owes money.
    var second=expense(new UUID[]{t[0],t[1],guest},t[1],6000);
    postJson("/sync",second,a,200);
    assertEquals(List.of(new Money.Transfer(guest,t[2],3000)),records.suggestions(t[0],a.user().id()));
    var payment=body("from",guest,"to",t[2],"amount",3000,"currency","INR","status","Pending");
    UUID id=UUID.randomUUID();
    postJson("/sync",op("settlement",id,t[0],0,payment),a,400);
    payment.put("familyRoute","/"+String.join(",",new TreeSet<>(List.of(t[1].toString(),t[2].toString()))));
    postJson("/sync",op("settlement",id,t[0],0,payment),a,200);
    payment.put("status","Paid");
    postJson("/sync",op("settlement",id,t[0],1,payment),b,403);
    postJson("/sync",op("settlement",id,t[0],1,payment),a,200);
    payment.put("status","Confirmed");
    postJson("/sync",op("settlement",id,t[0],2,payment),b,200);
    assertTrue(records.suggestions(t[0],a.user().id()).isEmpty());
    initial.putArray("families");
    postJson("/sync",op("trip",t[0],null,2,initial),a,200);
    assertEquals(List.of(new Money.Transfer(t[2],t[1],8000)), records.suggestions(t[0],a.user().id()));
    assertEquals("Confirmed",records.find(id).body().path("status").asText());
  }

  @Test
  void familyRulesRejectCrossTripDuplicateAndInactiveParticipants() throws Exception {
    var t=trip();
    var other=trip();
    var change=(ObjectNode)records.find(t[0]).body().deepCopy();
    for(var invalid : List.of(
        body("name","Home","coordinatorId",t[1],"members",List.of(t[1],other[1])),
        body("name","Home","coordinatorId",other[2],"members",List.of(t[1],t[2])),
        body("name","Home","coordinatorId",t[1],"members",List.of(t[1],t[1])))) {
      change.putArray("families").add(invalid);
      postJson("/sync",op("trip",t[0],null,1,change),a,400);
    }
    var valid=body("name","Home","coordinatorId",t[1],"members",List.of(t[1],t[2]));
    change.putArray("families").add(valid).add(valid.deepCopy().put("name","Second"));
    postJson("/sync",op("trip",t[0],null,1,change),a,400);
    change.putArray("families").add(valid);
    postJson("/sync",op("trip",t[0],null,1,change),a,200);
    postJson("/sync",op("participant",t[2],t[0],1,body("name","Bob","active",false)),a,400);
    change.putArray("families");
    postJson("/sync",op("trip",t[0],null,2,change),a,200);
    postJson("/sync",op("participant",t[2],t[0],1,body("name","Bob","active",false)),a,200);
    change.putArray("families").add(valid);
    postJson("/sync",op("trip",t[0],null,3,change),a,400);
  }

  @Test
  void invalidSplitsCurrencyAndSettlementPermissions() throws Exception {
    UUID[] t = trip();
    postJson("/invitations/join", body("token", invite(t)), b, 200);
    var expense = expense(t, t[1], 10000);
    expense.body().put("currency", "USD");
    postJson("/sync", expense, a, 400);
    expense.body().put("currency", "INR");
    expense.body().put("method", "EXACT");
    postJson("/sync", expense, a, 400);
    expense.body().put("method", "EQUAL");
    postJson("/sync", expense, a, 200);
    var settlement =
        op(
            "settlement",
            UUID.randomUUID(),
            t[0],
            0,
            body("from", t[2], "to", t[1], "amount", 5000, "currency", "INR", "status", "Pending"));
    postJson("/sync", settlement, b, 200);
    var paid = settlement.body().deepCopy().put("status", "Paid");
    postJson("/sync", op("settlement", settlement.id(), t[0], 1, paid), b, 200);
    var confirmed = paid.deepCopy().put("status", "Confirmed");
    postJson("/sync", op("settlement", settlement.id(), t[0], 2, confirmed), b, 403);
    postJson("/sync", op("settlement", settlement.id(), t[0], 2, confirmed), a, 200);
    assertTrue(records.suggestions(t[0], a.user().id()).isEmpty());
  }

  @Test
  void invitationExpiryAndOversizedInput() throws Exception {
    UUID[] t = trip();
    String token = invite(t);
    records
        .database()
        .update(
            "update invitation set expires_at=now()-interval '1 second' where token_hash=?",
            Auth.hash(token));
    postJson("/invitations/join", body("token", token), b, 400);
    mvc.perform(
            post("/api/sync")
                .header("Authorization", "Bearer " + a.token())
                .contentType("application/json")
                .content("x".repeat(65537)))
        .andExpect(status().isPayloadTooLarge());
  }

  @Test
  void concurrentEditsAcceptExactlyOneVersion() throws Exception {
    UUID id = UUID.randomUUID();
    records.write(
        a.user().id(),
        op(
            "account",
            id,
            null,
            0,
            body("name", "Concurrent", "currency", "INR", "openingBalance", 0)));
    try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
      var tasks = List.of(pool.submit(() -> attempt(id)), pool.submit(() -> attempt(id)));
      int accepted = 0;
      for (var task : tasks) accepted += task.get();
      assertEquals(1, accepted);
      assertEquals(2, records.find(id).version());
    }
  }

  int attempt(UUID id) {
    try {
      records.write(
          a.user().id(),
          op(
              "account",
              id,
              null,
              1,
              body("name", "Updated", "currency", "INR", "openingBalance", 1)));
      return 1;
    } catch (ApiError e) {
      assertEquals(409, e.status);
      return 0;
    }
  }

  @Test
  void differentMembersCannotOverwriteSameExpenseVersion() throws Exception {
    UUID[] t = trip();
    postJson("/invitations/join", body("token", invite(t)), b, 200);
    var first = expense(t, t[1], 10000);
    records.write(a.user().id(), first);
    try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
      var start = new java.util.concurrent.CountDownLatch(1);
      var results = new ArrayList<java.util.concurrent.Future<Integer>>();
      for (var session : List.of(a, b))
        results.add(
            pool.submit(
                () -> {
                  start.await();
                  try {
                    records.write(
                        session.user().id(), op("expense", first.id(), t[0], 1, first.body()));
                    return 1;
                  } catch (ApiError e) {
                    assertEquals(409, e.status);
                    return 0;
                  }
                }));
      start.countDown();
      int accepted = 0;
      for (var result : results) accepted += result.get();
      assertEquals(1, accepted);
      assertEquals(2, records.find(first.id()).version());
    }
  }

  @Test
  void deletedTripRetryIsIdempotent() throws Exception {
    UUID[] t = trip();
    var existing = records.find(t[0]);
    var deletion =
        new Records.Operation(
            UUID.randomUUID(), t[0], "trip", null, 1, true, (ObjectNode) existing.body());
    assertEquals(postJson("/sync", deletion, a, 200), postJson("/sync", deletion, a, 200));
    assertFalse(sync(a).path("records").toString().contains(t[0].toString()));
  }

  @Test
  void loginRateLimitAndSessionExpiry() throws Exception {
    for (int i = 0; i < 8; i++)
      postJson(
          "/auth/login",
          body("email", "absent@test.invalid", "password", "Wrong-password-123"),
          null,
          401);
    postJson(
        "/auth/login",
        body("email", "absent@test.invalid", "password", "Wrong-password-123"),
        null,
        429);
    var session =
        auth.login(new Auth.Credentials("charlie@test.invalid", "A-long-test-password!", null));
    records
        .database()
        .update(
            "update auth_session set expires_at=now()-interval '1 second' where token_hash=?",
            Auth.hash(session.token()));
    mvc.perform(get("/api/me").header("Authorization", "Bearer " + session.token()))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void validatesPersonalAmountsTransfersAndBudgetReferences() throws Exception {
    UUID first = UUID.randomUUID(), second = UUID.randomUUID();
    records.write(
        a.user().id(),
        op("account", first, null, 0, body("name", "One", "currency", "INR", "openingBalance", 0)));
    records.write(
        a.user().id(),
        op(
            "account",
            second,
            null,
            0,
            body("name", "Two", "currency", "INR", "openingBalance", 0)));
    ObjectNode tx =
        body(
            "description",
            "Transfer",
            "type",
            "TRANSFER",
            "date",
            "2026-10-01",
            "currency",
            "INR",
            "amount",
            100,
            "accountId",
            first,
            "toAccountId",
            first);
    postJson("/sync", op("transaction", UUID.randomUUID(), null, 0, tx), a, 400);
    tx.put("toAccountId", second.toString());
    postJson("/sync", op("transaction", UUID.randomUUID(), null, 0, tx), a, 200);
    tx.put("amount", -1);
    postJson("/sync", op("transaction", UUID.randomUUID(), null, 0, tx), a, 400);
    UUID[] t = trip();
    postJson(
        "/sync",
        op(
            "budget",
            UUID.randomUUID(),
            null,
            0,
            body(
                "name",
                "Not my trip",
                "amount",
                1000,
                "currency",
                "INR",
                "startDate",
                "2026-10-01",
                "period",
                "TRIP",
                "budgetTripId",
                t[0])),
        b,
        403);
    assertEquals(
        9,
        records
            .database()
            .queryForObject(
                "select count(*) from record where owner_id=? and kind='category'",
                Integer.class,
                a.user().id()));
  }
}
