package ru.itmo.weblab3.resource;

import jakarta.inject.Inject;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import ru.itmo.weblab3.config.ConfigKeys;
import ru.itmo.weblab3.config.ConfigProvider;
import ru.itmo.weblab3.exception.AccessDeniedException;
import ru.itmo.weblab3.security.Public;
import ru.itmo.weblab3.service.OutboxService;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Map;

/**
 * Internal Outbox API for the Node.js backend. It is not part of the user-facing API:
 * user JWT (even ADMIN) is NOT accepted here, the caller must present INTERNAL_SERVICE_TOKEN
 * in the X-Internal-Service-Token header. The reverse proxy additionally hides /api/internal/.
 */
@Public // skips the JWT filter; this resource performs its own service-token authentication
@Path("/internal/outbox")
@Produces(MediaType.APPLICATION_JSON)
public class OutboxResource {

    public static final String TOKEN_HEADER = "X-Internal-Service-Token";
    private static final int MIN_TOKEN_BYTES = 32;

    @Inject
    private OutboxService outboxService;

    @Context
    private HttpHeaders headers;

    /** Fails closed: without a configured token the internal API is unavailable to everybody. */
    private void requireInternalToken() {
        String expected = ConfigProvider.getOrDefault(ConfigKeys.INTERNAL_SERVICE_TOKEN, "");
        byte[] expectedBytes = expected.getBytes(StandardCharsets.UTF_8);
        if (expectedBytes.length < MIN_TOKEN_BYTES) {
            throw new AccessDeniedException("Internal service token is not configured");
        }
        String provided = headers == null ? null : headers.getHeaderString(TOKEN_HEADER);
        if (provided == null
                || !MessageDigest.isEqual(expectedBytes, provided.getBytes(StandardCharsets.UTF_8))) {
            throw new AccessDeniedException("Invalid internal service token");
        }
    }

    @GET
    public Response pending(@QueryParam("limit") @DefaultValue("25") int limit) {
        requireInternalToken();
        if (limit < 1 || limit > 100) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "limit must be between 1 and 100"))
                    .build();
        }
        List<Map<String, Object>> items = outboxService.findPending(limit);
        return Response.ok(Map.of("items", items)).build();
    }

    /** ACK removes the event from the queue. Repeated ACK of an absent event is idempotent. */
    @POST
    @Path("/{historyId}/ack")
    public Response acknowledge(@PathParam("historyId") long historyId) {
        requireInternalToken();
        outboxService.acknowledge(historyId);
        return Response.noContent().build();
    }
}
