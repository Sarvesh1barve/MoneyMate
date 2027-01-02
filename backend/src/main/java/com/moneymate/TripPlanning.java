package com.moneymate;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.net.URI;
import java.time.LocalDate;
import java.util.Set;

final class TripPlanning {
  static void validate(ObjectNode b) {
    Records.text(b, "title", 160);
    String type = Records.text(b, "planType", 20);
    ApiError.require(Set.of("NOTE", "ACTIVITY", "TRAVEL", "STAY", "CONTACT").contains(type), "Choose a plan type.");
    ApiError.require(Set.of("Planned", "Booked", "Done", "Cancelled").contains(Records.text(b, "status", 12)), "Choose a plan status.");
    for (String field : new String[]{"date", "endDate"}) {
      optional(b, field, 10);
      if (!b.path(field).asText().isBlank()) Records.date(b, field);
    }
    for (String field : new String[]{"time", "endTime"}) {
      optional(b, field, 5);
      ApiError.require(b.path(field).asText().isBlank() || b.path(field).asText().matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]"), "Use a valid local time.");
    }
    String date = b.path("date").asText(), end = b.path("endDate").asText();
    ApiError.require(!date.isBlank() || (b.path("time").asText().isBlank() && end.isBlank()), "Choose a starting date first.");
    ApiError.require(!end.isBlank() || b.path("endTime").asText().isBlank(), "Choose an ending date first.");
    ApiError.require(!Set.of("ACTIVITY", "TRAVEL", "STAY").contains(type) || !date.isBlank(), "Scheduled plans need a date.");
    if (!end.isBlank()) {
      ApiError.require(!LocalDate.parse(end).isBefore(LocalDate.parse(date)), "End date must follow the start date.");
      if (date.equals(end) && !b.path("time").asText().isBlank() && !b.path("endTime").asText().isBlank())
        ApiError.require(b.path("endTime").asText().compareTo(b.path("time").asText()) >= 0, "End time must follow the start time.");
    }
    optional(b, "location", 300);
    optional(b, "destination", 300);
    optional(b, "service", 160);
    optional(b, "bookingReference", 80);
    optional(b, "seat", 80);
    optional(b, "contactName", 100);
    optional(b, "phone", 30);
    ApiError.require(b.path("phone").asText().isBlank() || b.path("phone").asText().matches("[+0-9() .-]{3,30}"), "Use a valid phone number.");
    optional(b, "bookingUrl", 2000);
    if (!b.path("bookingUrl").asText().isBlank()) {
      URI url = URI.create(b.path("bookingUrl").asText());
      ApiError.require("https".equalsIgnoreCase(url.getScheme()) && url.getHost() != null && url.getUserInfo() == null, "Booking links must use HTTPS without credentials.");
    }
  }

  private static void optional(ObjectNode b, String key, int max) {
    if (!b.has(key) || b.path(key).isNull()) b.put(key, "");
    ApiError.require(b.path(key).isTextual() && b.path(key).asText().length() <= max, "Invalid " + key + ".");
    b.put(key, b.path(key).asText().strip());
  }
}
