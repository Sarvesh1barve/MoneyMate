package com.moneymate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/trips/{trip}/plans/{plan}/files")
public class TripAttachments {
  static final int MAX_BYTES = 5 * 1024 * 1024;
  final Records records;
  TripAttachments(Records records) { this.records = records; }

  void access(UUID trip, UUID plan, UUID user) {
    records.lockTrip(trip);
    records.requireMember(trip, user);
    var entry = records.reference(plan, "plan", user, trip);
    if (entry.deleted()) throw new ApiError(404, "This plan is no longer available.");
  }

  @GetMapping
  @Transactional
  public List<Map<String, Object>> list(Authentication a, @PathVariable UUID trip, @PathVariable UUID plan) {
    access(trip, plan, Auth.id(a));
    return records.database().queryForList("select id,name,size,media_type as \"mediaType\",created_at as \"createdAt\" from trip_attachment where plan_id=? and trip_id=? and deleted=false order by created_at,id", plan, trip);
  }

  @PostMapping(value="/{id}", consumes=MediaType.APPLICATION_OCTET_STREAM_VALUE)
  @Transactional
  public Map<String, Object> upload(Authentication a, @PathVariable UUID trip, @PathVariable UUID plan,
      @PathVariable UUID id, @RequestParam String name, @RequestBody byte[] content) throws Exception {
    UUID user = Auth.id(a);
    access(trip, plan, user);
    ApiError.require(content.length > 0 && content.length <= MAX_BYTES, "Tickets must be no larger than 5 MiB.");
    ApiError.require(name.length() <= 120 && name.matches("[^\\p{Cntrl}/\\\\]+") && !name.isBlank(), "Choose a valid filename, up to 120 characters.");
    String media = mediaType(content);
    String extension = media.equals("application/pdf") ? ".pdf" : media.equals("image/png") ? ".png" : ".jpg";
    String lower = name.toLowerCase(Locale.ROOT);
    ApiError.require(lower.endsWith(extension) || (extension.equals(".jpg") && lower.endsWith(".jpeg")), "Filename must match the PDF, PNG or JPEG file type.");
    String digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
    var previous = records.database().queryForList("select plan_id,trip_id,name,digest,deleted from trip_attachment where id=?", id);
    if (!previous.isEmpty()) {
      var old = previous.getFirst();
      if (!plan.equals(old.get("plan_id")) || !trip.equals(old.get("trip_id")) || !name.equals(old.get("name")) || !digest.equals(old.get("digest")) || Boolean.TRUE.equals(old.get("deleted")))
        throw new ApiError(409, "This upload ID was already used. Choose the file again to start a new upload.");
      return Map.of("id", id, "name", name, "size", content.length);
    }
    ApiError.require(records.database().queryForObject("select count(*) from trip_attachment where plan_id=? and deleted=false", Integer.class, plan) < 10, "Each plan supports up to 10 files.");
    ApiError.require(records.database().queryForObject("select coalesce(sum(size),0) from trip_attachment where trip_id=? and deleted=false", Long.class, trip) + content.length <= 50L * 1024 * 1024, "This trip has reached its 50 MiB file limit. Remove unused files first.");
    records.database().update("insert into trip_attachment(id,plan_id,trip_id,uploaded_by,name,media_type,size,digest,content) values (?,?,?,?,?,?,?,?,?)", id,plan,trip,user,name,media,content.length,digest,content);
    records.activity(trip, user, "Uploaded ticket file", plan);
    return Map.of("id", id, "name", name, "size", content.length);
  }

  static String mediaType(byte[] content) {
    if (content.length >= 8 && Arrays.equals(Arrays.copyOf(content, 5), "%PDF-".getBytes(StandardCharsets.US_ASCII))) return "application/pdf";
    if (content.length >= 8 && Arrays.equals(Arrays.copyOf(content, 8), new byte[]{(byte)137,80,78,71,13,10,26,10})) return "image/png";
    if (content.length >= 3 && content[0] == (byte)255 && content[1] == (byte)216 && content[2] == (byte)255) return "image/jpeg";
    throw new ApiError(400, "Choose a PDF, PNG or JPEG file. Other file types are not supported.");
  }

  @GetMapping("/{id}")
  @Transactional
  public ResponseEntity<byte[]> download(Authentication a, @PathVariable UUID trip, @PathVariable UUID plan, @PathVariable UUID id) {
    access(trip, plan, Auth.id(a));
    var rows = records.database().queryForList("select name,content from trip_attachment where id=? and trip_id=? and plan_id=? and deleted=false", id,trip,plan);
    if (rows.isEmpty()) throw new ApiError(404, "File is unavailable.");
    var file = rows.getFirst();
    return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM)
        .header("Content-Security-Policy", "sandbox; default-src 'none'")
        .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename((String)file.get("name"), StandardCharsets.UTF_8).build().toString())
        .body((byte[])file.get("content"));
  }

  @DeleteMapping("/{id}")
  @Transactional
  public Map<String, Boolean> delete(Authentication a, @PathVariable UUID trip, @PathVariable UUID plan, @PathVariable UUID id) {
    UUID user = Auth.id(a);
    access(trip,plan,user);
    int changed = records.database().update("update trip_attachment set deleted=true,content=null where id=? and trip_id=? and plan_id=? and deleted=false", id,trip,plan);
    if (changed > 0) records.activity(trip,user,"Removed ticket file",plan);
    return Map.of("ok",true);
  }
}
