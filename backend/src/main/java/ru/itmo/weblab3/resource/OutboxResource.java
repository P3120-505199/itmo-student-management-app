package ru.itmo.weblab3.resource;

import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.SecurityContext;
import ru.itmo.weblab3.service.OutboxService;

import java.util.List;
import java.util.Map;

@Path("/internal/outbox")
@Produces(MediaType.APPLICATION_JSON)
public class OutboxResource {

    @Inject
    private OutboxService outboxService;

    @Context
    private SecurityContext securityContext;

    private void requireAdmin() {
        if (securityContext == null || !securityContext.isUserInRole("ADMIN")) {
            throw new jakarta.ws.rs.ForbiddenException("ADMIN role required");
        }
    }

    @GET
    public Response pending(@QueryParam("limit") @DefaultValue("25") int limit) {
        requireAdmin();
        if (limit < 1 || limit > 100) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("error", "limit must be between 1 and 100"))
                    .build();
        }
        List<Map<String, Object>> items = outboxService.findPending(limit);
        return Response.ok(Map.of("items", items)).build();
    }

    @POST
    @Path("/{historyId}/ack")
    public Response acknowledge(@PathParam("historyId") long historyId) {
        requireAdmin();
        outboxService.acknowledge(historyId);
        return Response.noContent().build();
    }

    @POST
    @Path("/{historyId}/failure")
    @Consumes(MediaType.APPLICATION_JSON)
    public Response failure(@PathParam("historyId") long historyId, Map<String, String> body) {
        requireAdmin();
        outboxService.recordFailure(historyId, body == null ? null : body.get("message"));
        return Response.noContent().build();
    }
}
