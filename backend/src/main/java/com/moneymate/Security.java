package com.moneymate;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.cors.*;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration
class Security {
  @Bean
  SecurityFilterChain chain(
      HttpSecurity http, Auth auth, @Value("${moneymate.cors-origins}") String origins)
      throws Exception {
    var cors = new CorsConfiguration();
    cors.setAllowedOrigins(Arrays.stream(origins.split(",")).map(String::strip).toList());
    cors.setAllowedMethods(List.of("GET", "POST", "DELETE", "OPTIONS"));
    cors.setAllowedHeaders(List.of("Authorization", "Content-Type", "ngrok-skip-browser-warning"));
    cors.setAllowCredentials(false);
    var source = new UrlBasedCorsConfigurationSource();
    source.registerCorsConfiguration("/api/**", cors);
    return http.cors(c -> c.configurationSource(source))
        .csrf(c -> c.disable())
        .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .authorizeHttpRequests(
            a ->
                a.requestMatchers("/api/auth/login", "/api/auth/register", "/api/auth/password-reset/request", "/api/auth/password-reset/confirm", "/api/health", "/api/auth/device/challenge", "/api/auth/device/verify", "/api/auth/passkey/options", "/api/auth/passkey/verify")
                    .permitAll()
                    .anyRequest()
                    .authenticated())
        .exceptionHandling(
            e ->
                e.authenticationEntryPoint(
                    (req, res, error) -> {
                      res.setStatus(401);
                      res.setContentType("application/json");
                      res.getWriter()
                          .write(
                              "{\"message\":\"Sign in to synchronize. Your offline workspace is"
                                  + " still available.\"}");
                    }))
        .addFilterBefore(
            new OncePerRequestFilter() {
              @Override
              protected void doFilterInternal(
                  HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                  throws IOException, ServletException {
                response.setHeader("Cache-Control", "no-store");
                response.setHeader("Referrer-Policy", "no-referrer");
                response.setHeader("X-Content-Type-Options", "nosniff");
                response.setHeader("X-Frame-Options", "DENY");
                String header = request.getHeader("Authorization");
                if (header != null && header.startsWith("Bearer ") && header.length() < 200) {
                  UUID user = auth.authenticate(header.substring(7));
                  if (user != null)
                    SecurityContextHolder.getContext()
                        .setAuthentication(
                            new UsernamePasswordAuthenticationToken(
                                user.toString(), null, List.of()));
                }
                HttpServletRequest bounded = request;
                if (request.getMethod().equals("POST")) {
                  boolean fileUpload = request.getRequestURI().matches("/api/trips/[0-9a-fA-F-]{36}/plans/[0-9a-fA-F-]{36}/files/[0-9a-fA-F-]{36}");
                  if (fileUpload && SecurityContextHolder.getContext().getAuthentication() == null) {
                    response.sendError(401);
                    return;
                  }
                  if (fileUpload) {
                    try {
                      auth.throttle("file-upload:" + SecurityContextHolder.getContext().getAuthentication().getName(), 20);
                    } catch (ApiError error) {
                      response.setStatus(error.status);
                      response.setContentType("application/json");
                      response.getWriter().write("{\"message\":\"Too many uploads. Try again in a minute.\"}");
                      return;
                    }
                  }
                  int limit = fileUpload ? TripAttachments.MAX_BYTES : 65536;
                  byte[] body = request.getInputStream().readNBytes(limit + 1);
                  if (body.length > limit) {
                    response.sendError(413);
                    return;
                  }
                  bounded =
                      new HttpServletRequestWrapper(request) {
                        @Override
                        public ServletInputStream getInputStream() {
                          var input = new ByteArrayInputStream(body);
                          return new ServletInputStream() {
                            public int read() {
                              return input.read();
                            }

                            public boolean isFinished() {
                              return input.available() == 0;
                            }

                            public boolean isReady() {
                              return true;
                            }

                            public void setReadListener(ReadListener listener) {}
                          };
                        }
                      };
                }
                chain.doFilter(bounded, response);
              }
            },
            UsernamePasswordAuthenticationFilter.class)
        .build();
  }
}
