package com.moneymate;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@Service
public class PasswordReset {
  public record Request(@NotBlank @Email @Size(max = 254) String email) {}
  public record Confirm(@NotBlank String token, @NotBlank @Size(min = 12, max = 64) String password) {}
  private final JdbcTemplate db;
  private final Auth auth;
  private final ObjectProvider<JavaMailSender> sender;
  private final String from;
  private final String frontend;
  private final String host;

  PasswordReset(JdbcTemplate db, Auth auth, ObjectProvider<JavaMailSender> sender,
      @Value("${moneymate.reset-from:}") String from,
      @Value("${moneymate.frontend-url}") String frontend,
      @Value("${spring.mail.host:}") String host) {
    this.db = db; this.auth = auth; this.sender = sender;
    this.from = from; this.frontend = frontend; this.host = host;
  }

  @Transactional
  public void request(String email) {
    if (host.isBlank() || from.isBlank() || sender.getIfAvailable() == null)
      throw new ApiError(503, "Password reset email is not configured on the server.");
    String normalized = email.strip().toLowerCase(Locale.ROOT);
    var users = db.query("select id from app_user where email=?",
        (r, n) -> r.getObject(1, UUID.class), normalized);
    if (users.isEmpty()) return;
    UUID user = users.getFirst();
    String token = auth.secret();
    db.update("insert into password_reset(user_id,token_hash,expires_at) values (?,?,?) on conflict (user_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at,created_at=now()",
        user, Auth.hash(token), Timestamp.from(Instant.now().plusSeconds(900)));
    SimpleMailMessage message = new SimpleMailMessage();
    message.setFrom(from);
    message.setTo(normalized);
    message.setSubject("Reset your MoneyMate password");
    message.setText("Open this link within 15 minutes to reset your MoneyMate password:\n\n"
        + frontend.replaceAll("/+$", "") + "/#/reset?token=" + token
        + "\n\nIf you did not request this, you can ignore this email.");
    try { sender.getObject().send(message); }
    catch (RuntimeException e) { throw new ApiError(503, "Password reset email could not be sent. Try again later."); }
  }

  @Transactional
  public void confirm(Confirm input) {
    if (input.token().length() != 43 || input.password().getBytes(StandardCharsets.UTF_8).length > 72)
      throw new ApiError(400, "Invalid or expired reset link or password.");
    var rows = db.query("select user_id from password_reset where token_hash=? and expires_at>now() for update",
        (r, n) -> r.getObject(1, UUID.class), Auth.hash(input.token()));
    if (rows.isEmpty()) throw new ApiError(400, "Invalid or expired reset link.");
    UUID user = rows.getFirst();
    db.update("delete from password_reset where user_id=?", user);
    db.update("update app_user set password_hash=? where id=?", new org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder(12).encode(input.password()), user);
    db.update("delete from auth_session where user_id=?", user);
    db.update("delete from remembered_device where user_id=?", user);
    db.update("delete from passkey where user_id=?", user);
    db.update("delete from signin_challenge where user_id=?", user);
  }
}

@RestController
@RequestMapping("/api/auth/password-reset")
class PasswordResetController {
  private final PasswordReset reset;
  private final Auth auth;
  PasswordResetController(PasswordReset reset, Auth auth) { this.reset = reset; this.auth = auth; }

  @PostMapping("/request")
  Map<String, String> request(@Valid @RequestBody PasswordReset.Request input, HttpServletRequest request) {
    auth.throttle("reset-email:" + input.email().strip().toLowerCase(Locale.ROOT), 3);
    auth.throttle("reset-ip:" + request.getRemoteAddr(), 30);
    reset.request(input.email());
    return Map.of("message", "If this account exists, a reset link has been sent.");
  }

  @PostMapping("/confirm")
  Map<String, Boolean> confirm(@Valid @RequestBody PasswordReset.Confirm input, HttpServletRequest request) {
    auth.throttle("reset-confirm:" + request.getRemoteAddr(), 30);
    reset.confirm(input);
    return Map.of("ok", true);
  }
}
