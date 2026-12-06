package ru.itmo.weblab3.resource;

import jakarta.inject.Inject;
import jakarta.validation.Valid;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.SecurityContext;
import java.security.Principal;
import ru.itmo.weblab3.dto.StudentCreateDto;
import ru.itmo.weblab3.dto.StudentResponseDto;
import ru.itmo.weblab3.dto.StudentUpdateDto;
import ru.itmo.weblab3.dto.StudentPatchDto;
import ru.itmo.weblab3.dto.StudentQueryDto;
import ru.itmo.weblab3.service.StudentService;
import ru.itmo.weblab3.util.Logs;
import ru.itmo.weblab3.http.Query;


import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Map;
import java.util.logging.Logger;

import io.swagger.v3.oas.annotations.security.SecurityRequirement;


@Path("/students")
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
@SecurityRequirement(name = "bearerAuth")
public class StudentResource {

    private static final Logger LOG =
            Logger.getLogger(StudentResource.class.getName());

    @Context
    private SecurityContext securityContext;

    private String actor() {
        Principal principal =
                securityContext == null
                        ? null
                        : securityContext.getUserPrincipal();

        return principal == null
                ? "anonymous"
                : principal.getName();
    }

    private static final DateTimeFormatter DATE_FORMATTER =
            DateTimeFormatter.ofPattern("dd-MM-yyyy");

    @Inject
    private StudentService studentService;

    @GET
    public Response getStudents() {
        return findStudents(
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                "id",
                "asc",
                0,
                100
        );
    }


    @Query
    public Response queryStudents(
            StudentQueryDto query
    ) {
        if (query == null) {
            query = new StudentQueryDto();
        }

        return findStudents(
                query.getFullName(),
                query.getIsuId(),
                query.getGroup(),
                query.getDormitoryNumber(),
                query.getRoomNumber(),
                query.getMoveInDate(),
                query.getIsForeign(),
                query.getNotes(),
                query.getSortBy(),
                query.getSortDirection(),
                query.getPage(),
                query.getSize()
        );
    }


    private Response findStudents(
            String fullName,
            Integer isuId,
            String group,
            Integer dormitoryNumber,
            Integer roomNumber,
            String moveInDate,
            Boolean isForeign,
            String notes,
            String sortBy,
            String sortDirection,
            Integer page,
            Integer size
    ) {
        LocalDate parsedMoveInDate =
                parseMoveInDate(moveInDate);
        List<StudentResponseDto> students =
                studentService.findFiltered(
                        fullName,
                        isuId,
                        group,
                        dormitoryNumber,
                        roomNumber,
                        parsedMoveInDate,
                        isForeign,
                        notes,
                        sortBy,
                        sortDirection,
                        page,
                        size
                );

        return Response.ok(students).build();
    }

    @GET
    @Path("/revision")
    public Response getStudentsRevision() {
        return Response.ok(Map.of("revision", studentService.getRevision())).build();
    }

    @GET
    @Path("/{id}")
    public Response getStudentById(
            @PathParam("id") Long id
    ) {
        StudentResponseDto student =
                studentService.findById(id);

        return Response.ok(student).build();
    }

    @POST
    public Response createStudent(@Valid StudentCreateDto dto) {
        StudentResponseDto createdStudent = studentService.create(dto, actor());

        LOG.info(
                "Student created: id="
                        + createdStudent.getId()
                        + ", by="
                        + Logs.clean(actor())
        );

        return Response
                .status(Response.Status.CREATED)
                .entity(createdStudent)
                .build();
    }

    @PUT
    @Path("/{id}")
    public Response updateStudent(
            @PathParam("id") Long id,
            @Valid StudentUpdateDto dto,
            @HeaderParam("If-Match") Long expectedVersion
    ) {
        StudentResponseDto updatedStudent = studentService.update(id, dto, actor(), expectedVersion);

        LOG.info(
                "Student updated (PUT): id="
                        + id
                        + ", by="
                        + Logs.clean(actor())
        );

        return Response.ok(updatedStudent).build();
    }

    @DELETE
    @Path("/{id}")
    public Response deleteStudent(@PathParam("id") Long id) {
        studentService.delete(id, actor());

        LOG.info(
                "Student deleted: id="
                        + id
                        + ", by="
                        + Logs.clean(actor())
        );

        return Response.noContent().build();
    }

    @POST
    @Path("/{id}/restore")
    public Response restoreStudent(@PathParam("id") Long id) {
        StudentResponseDto restoredStudent = studentService.restore(id, actor());
        LOG.info("Student restored: id=" + id + ", by=" + Logs.clean(actor()));
        return Response.ok(restoredStudent).build();
    }

    @PATCH
    @Path("/{id}")
    public Response patchStudent(
            @PathParam("id") Long id,
            @Valid StudentPatchDto dto,
            @HeaderParam("If-Match") Long expectedVersion
    ) {
        StudentResponseDto updatedStudent = studentService.patch(id, dto, actor(), expectedVersion);

        LOG.info(
                "Student updated (PATCH): id="
                        + id
                        + ", by="
                        + Logs.clean(actor())
        );

        return Response.ok(updatedStudent).build();
    }

    private LocalDate parseMoveInDate(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }

        try {
            return LocalDate.parse(value, DATE_FORMATTER);
        } catch (DateTimeParseException exception) {
            throw new BadRequestException(
                    "moveInDate должно быть формата DD-MM-YYYY"
            );
        }
    }
}