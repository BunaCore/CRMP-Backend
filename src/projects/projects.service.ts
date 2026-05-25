import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { ProjectsRepository } from './projects.repository';
import { PublishProjectDto, PublicProjectDto } from './dto';
import { GetProjectsQueryDto } from './dto/get-projects-query.dto';
import { UpdateProjectVisibilityDto } from './dto/update-project-visibility.dto';
import { UpdateProjectAssetsDto } from './dto/update-project-assets.dto';
import { AbilityFactory } from 'src/access-control/ability.factory';
import {
  buildProjectAuthorizationWhere,
  buildProjectRequestWhere,
  combineWithAnd,
} from './conditions/project.condition';
import { buildPaginationMeta } from 'src/common/pagination/utils/build-pagination-meta';
import { sql, eq } from 'drizzle-orm';
import * as schema from 'src/db/schema';
import { DrizzleService } from 'src/db/db.service';
import { FilesService } from 'src/common/files/files.service';
import { MailService } from 'src/mail/mail.service';
import { EmailType } from 'src/mail/dto/email-type.enum';
import { AuditLogsService } from 'src/audit-logs/audit-logs.service';
import {
  AuditAction,
  AuditActionValue,
} from 'src/audit-logs/types/audit-action.enum';
import { MlService } from 'src/ml/ml.service';
import { TiptapRenderer } from 'src/documents/tiptap-renderer.service';

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  private static readonly requiredUploadFields = [
    'buffer',
    'originalname',
    'mimetype',
  ] as const;

  constructor(
    readonly repository: ProjectsRepository,
    private readonly abilityFactory: AbilityFactory,
    private readonly drizzle: DrizzleService,
    private readonly filesService: FilesService,
    private readonly mailService: MailService,
    private readonly auditLogsService: AuditLogsService,
    private readonly mlService: MlService,
    private readonly tiptapRenderer: TiptapRenderer,
  ) {}

  async getProjectsForUser(userId: string) {
    const projects = await this.repository.findProjectsByUserId(userId);
    if (projects.length === 0) return [];

    // Bulk-fetch all defence schedules for these projects in one query
    const projectIds = projects.map((p) => p.projectId);
    const defencesMap =
      await this.repository.getProjectDefencesByProjectIds(projectIds);

    return projects.map((p) => ({
      ...p,
      defenceSchedules: (defencesMap.get(p.projectId) ?? []).map((d) => ({
        id: d.id,
        defenceDate: d.defenceDate?.toISOString(),
        location: d.location,
        note: d.note ?? null,
        scheduledBy: d.scheduledBy ?? null,
        createdAt: d.createdAt?.toISOString() ?? new Date().toISOString(),
      })),
    }));
  }

  async getProjectById(projectId: string) {
    const [project, members] = await Promise.all([
      this.repository.findProjectById(projectId),
      this.repository.getProjectMembersWithDetails(projectId),
    ]);
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const [budget, defenceSchedules, proposal] = await Promise.all([
      this.repository.getProjectBudgetByProjectId(projectId),
      this.repository.getProjectDefencesByProjectId(projectId),
      this.drizzle.db
        .select({ id: schema.proposals.id })
        .from(schema.proposals)
        .where(eq(schema.proposals.projectId, projectId))
        .limit(1)
        .then((rows) => rows[0]),
    ]);

    return {
      ...project,
      members,
      budget,
      proposalId: proposal?.id ?? null,
      defenceSchedules: defenceSchedules.map((d) => ({
        id: d.id,
        defenceDate: d.defenceDate?.toISOString(),
        location: d.location,
        note: d.note ?? null,
        scheduledBy: d.scheduledBy ?? null,
        createdAt: d.createdAt?.toISOString() ?? new Date().toISOString(),
      })),
    };
  }

  async isUserMemberOfProject(
    userId: string,
    projectId: string,
  ): Promise<boolean> {
    return this.repository.isUserMemberOfProject(userId, projectId);
  }

  async canReadProject(userId: string, projectId: string): Promise<boolean> {
    const isMember = await this.isUserMemberOfProject(userId, projectId);
    if (isMember) return true;

    // Check CASL ability — admin/coordinator/evaluator roles have ADMIN_VIEW
    // which grants 'access' on 'AdminDashboard'. We use this as a proxy
    // since PROJECT_READ is not always assigned to admin roles.
    const ability = await this.abilityFactory.createAbility(userId);
    const hasAdminAccess = ability.rules.some(
      (r) =>
        !r.inverted &&
        // Explicitly granted project read
        ((r.action === 'read' &&
          (r.subject === 'Project' || r.subject === 'all')) ||
          // Admin dashboard access — coordinators, evaluators, DGC, etc.
          (r.action === 'access' && r.subject === 'AdminDashboard') ||
          // Evaluation read — evaluators assigned to the project
          (r.action === 'read' && r.subject === 'Evaluation')),
    );
    return hasAdminAccess;
  }

  async getProjectMembers(projectId: string) {
    return this.repository.getProjectMembers(projectId);
  }

  async publishProject(
    projectId: string,
    userId: string,
    dto: PublishProjectDto,
  ): Promise<PublicProjectDto> {
    // Verify project exists
    const project = await this.repository.findProjectById(projectId);
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    // Verify user is PI of the project
    const isPI = await this.repository.isUserPIOfProject(userId, projectId);
    if (!isPI) {
      throw new ForbiddenException('Only project PI can publish this project');
    }

    // Update project to public
    await this.repository.updateProjectPublish(projectId, userId, {
      isPublic: true,
      publicFileUrl: dto.publicFileUrl,
      bannerUrl: dto.bannerUrl,
    });

    void this.logAudit({
      actorUserId: userId,
      action: AuditAction.STATUS_CHANGED,
      entityType: 'projects',
      entityId: projectId,
      metadata: {
        operation: 'PUBLISH_PROJECT',
        publicFileUrl: dto.publicFileUrl,
        bannerUrl: dto.bannerUrl ?? null,
      },
    });

    // Return published project details
    return this.getPublicProjectById(projectId);
  }

  async getPublicProjects(query: GetProjectsQueryDto) {
    const page = query?.page ?? 1;
    const limit = query?.limit ?? 10;

    const { data: projects, pagination } =
      await this.repository.findPublicProjects(query?.search, { page, limit });

    if (!projects || projects.length === 0) {
      return { items: [], meta: buildPaginationMeta(page, limit, 0) };
    }

    // Bulk fetch members for these projects and include only PI and MEMBER roles
    const projectIds = projects.map((p: any) => p.projectId);
    const membersMap = await Promise.all(
      projectIds.map((id) => this.repository.getProjectMembersWithDetails(id)),
    );

    const items = projects.map((p: any, idx: number) => ({
      ...this.mapToPublicProjectDto(p),
      members: (membersMap[idx] ?? [])
        .filter((m: any) => m.role === 'PI' || m.role === 'MEMBER')
        .map((m: any) => ({
          userId: m.userId,
          fullName: m.fullName,
          email: null,
          avatarUrl: m.avatarUrl,
          role: m.role,
          addedAt: m.addedAt ?? null,
        })),
    }));

    return {
      items,
      meta: buildPaginationMeta(page, limit, pagination.total),
    };
  }

  async getPublicProjectById(projectId: string): Promise<PublicProjectDto> {
    const [project, members] = await Promise.all([
      this.repository.findPublicProjectById(projectId),
      this.repository.getProjectMembersWithDetails(projectId),
    ]);
    if (!project) {
      throw new NotFoundException('Public project not found');
    }

    const budget = await this.repository.getProjectBudgetByProjectId(projectId);

    // Filter members to include only PI and MEMBER roles for public view
    const filteredMembers = (members ?? [])
      .filter((m: any) => m.role === 'PI' || m.role === 'MEMBER')
      .map((m: any) => ({
        userId: m.userId,
        fullName: m.fullName,
        email: null,
        avatarUrl: m.avatarUrl,
        role: m.role,
        addedAt: m.addedAt ?? null,
      }));

    return {
      ...this.mapToPublicProjectDto(project),
      members: filteredMembers,
      budget,
    };
  }

  private mapToPublicProjectDto(project: any): PublicProjectDto {
    return {
      projectId: project.projectId,
      projectTitle: project.projectTitle,
      projectDescription: project.projectDescription,
      researchArea: project.researchArea,
      bannerUrl: project.bannerUrl,
      publicFileUrl: project.publicFileUrl,
      projectProgram: project.projectProgram,
      department: project.department,
      departmentId: project.departmentId,
      publishedAt: project.publishedAt,
      durationMonths: project.durationMonths,
    };
  }

  async getProjects(query: GetProjectsQueryDto, userId: string) {
    // 1. Get user ability for authorization rules
    const ability = await this.abilityFactory.createAbility(userId);

    // 2. Build WHERE clause from authorization rules
    const authWhere = buildProjectAuthorizationWhere(
      this.drizzle.db,
      ability,
      userId,
    );
    if (authWhere === sql`1 = 0`) {
      this.logger.debug(
        { userId },
        'User has no project read permissions (auth rules blocked)',
      );
      return {
        data: [],
        pagination: {
          page: query.page || 1,
          limit: query.limit || 10,
          total: 0,
          pages: 0,
        },
      };
    }

    // 3. Build WHERE clause from request query parameters
    const requestWhere = buildProjectRequestWhere(
      this.drizzle.db,
      query,
      userId,
    );

    // 4. Combine both conditions with AND
    const where = combineWithAnd([authWhere, requestWhere]);

    // 5. Log the action
    this.logger.debug(
      {
        userId,
        query,
        authWhere: String(authWhere),
        requestWhere: String(requestWhere),
        where: String(where),
      },
      'Fetching projects with filters',
    );

    // 6. Execute paginated query using shared pagination meta
    const page = query.page || 1;
    const limit = query.limit || 10;
    const result = await this.repository.getProjects(where, { page, limit });

    return {
      items: result.data,
      meta: buildPaginationMeta(page, limit, result.pagination.total),
    };
  }

  async updateProjectVisibility(
    projectId: string,
    userId: string,
    dto: UpdateProjectVisibilityDto,
  ): Promise<{ isPublic: boolean }> {
    // Verify project exists and user is PI
    const project = await this.repository.findProjectById(projectId);
    if (!project) {
      throw new BadRequestException('Project not found');
    }

    const isPI = await this.repository.isUserPIOfProject(userId, projectId);
    if (!isPI) {
      throw new ForbiddenException('Only project PI can update visibility');
    }

    // Update visibility
    await this.repository.updateProjectVisibility(projectId, dto.isPublic);

    void this.logAudit({
      actorUserId: userId,
      action: AuditAction.STATUS_CHANGED,
      entityType: 'projects',
      entityId: projectId,
      metadata: {
        operation: 'UPDATE_PROJECT_VISIBILITY',
        isPublic: dto.isPublic,
      },
    });

    return { isPublic: dto.isPublic };
  }

  async updateProjectAssets(
    projectId: string,
    userId: string,
    dto: UpdateProjectAssetsDto,
  ): Promise<{ bannerUrl?: string | null; publicFileUrl?: string | null }> {
    // Verify project exists and user is PI
    const project = await this.repository.findProjectById(projectId);
    if (!project) {
      throw new BadRequestException('Project not found');
    }

    const isPI = await this.repository.isUserPIOfProject(userId, projectId);
    if (!isPI) {
      throw new ForbiddenException('Only project PI can update assets');
    }

    // Update assets with fallback to existing values
    const bannerUrl = dto.bannerUrl ?? project.bannerUrl;
    const publicFileUrl = dto.publicFileUrl ?? project.publicFileUrl;

    await this.repository.updateProjectAssets(projectId, {
      bannerUrl: bannerUrl ?? undefined,
      publicFileUrl: publicFileUrl ?? undefined,
    });

    void this.logAudit({
      actorUserId: userId,
      action: AuditAction.UPDATED,
      entityType: 'projects',
      entityId: projectId,
      metadata: {
        operation: 'UPDATE_PROJECT_ASSETS',
        bannerUrl,
        publicFileUrl,
      },
    });

    return { bannerUrl, publicFileUrl };
  }

  async uploadBanner(
    projectId: string,
    userId: string,
    file: {
      buffer: Buffer;
      originalname: string;
      mimetype: string;
    },
  ): Promise<{ fileId: string; url: string }> {
    this.ensureUploadFile(file);

    // Verify project exists and user is PI
    const project = await this.repository.findProjectById(projectId);
    if (!project) {
      throw new BadRequestException('Project not found');
    }

    const isPI = await this.repository.isUserPIOfProject(userId, projectId);
    if (!isPI) {
      throw new ForbiddenException('Only project PI can upload banner');
    }

    // Upload and attach file
    const result = await this.filesService.uploadAndAttachPublicFile(
      file.buffer,
      file.originalname,
      file.mimetype,
      'PROJECT_BANNER',
      projectId,
      userId,
    );

    // Update project with fileId and URL
    await this.repository.updateProjectAssets(projectId, {
      bannerFileId: result.fileId,
      bannerUrl: result.url,
    });

    void this.logAudit({
      actorUserId: userId,
      action: AuditAction.CREATED,
      entityType: 'files',
      entityId: result.fileId,
      metadata: {
        operation: 'UPLOAD_PROJECT_BANNER',
        projectId,
        url: result.url,
      },
    });

    return result;
  }

  async uploadPublicFile(
    projectId: string,
    userId: string,
    file: {
      buffer: Buffer;
      originalname: string;
      mimetype: string;
    },
  ): Promise<{ fileId: string; url: string }> {
    this.ensureUploadFile(file);

    // Verify project exists and user is PI
    const project = await this.repository.findProjectById(projectId);
    if (!project) {
      throw new BadRequestException('Project not found');
    }

    const isPI = await this.repository.isUserPIOfProject(userId, projectId);
    if (!isPI) {
      throw new ForbiddenException('Only project PI can upload public file');
    }

    // Upload and attach file
    const result = await this.filesService.uploadAndAttachPublicFile(
      file.buffer,
      file.originalname,
      file.mimetype,
      'PROJECT_FILE',
      projectId,
      userId,
    );

    // Update project with fileId and URL
    await this.repository.updateProjectAssets(projectId, {
      publicFileId: result.fileId,
      publicFileUrl: result.url,
    });

    void this.logAudit({
      actorUserId: userId,
      action: AuditAction.CREATED,
      entityType: 'files',
      entityId: result.fileId,
      metadata: {
        operation: 'UPLOAD_PROJECT_FILE',
        projectId,
        url: result.url,
      },
    });

    return result;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Project Defence Scheduling
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Schedule a defence for a project (project phase).
   * Multiple defences per project are allowed (rescheduling).
   */
  async scheduleProjectDefence(
    projectId: string,
    scheduledBy: string,
    dto: { defenceDate: string; location: string; note?: string },
  ) {
    const project = await this.repository.findProjectById(projectId);
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const defence = await this.repository.createProjectDefence({
      projectId,
      scheduledBy,
      defenceDate: new Date(dto.defenceDate),
      location: dto.location,
      note: dto.note,
    });

    // Automatically update project stage to 'Under Review'
    await this.drizzle.db
      .update(schema.projects)
      .set({ projectStage: 'Under Review' })
      .where(eq(schema.projects.projectId, projectId));

    // Send email to all project members
    const members = await this.repository.getProjectMembers(projectId);
    for (const member of members) {
      if (member.email) {
        this.mailService
          .sendEmail(EmailType.DEFENSE_SCHEDULED, member.email, {
            recipientName: member.fullName || 'Member',
            proposalTitle: project.projectTitle, // The template calls it proposalTitle
            defenseDate: defence.defenceDate.toLocaleDateString(),
            defenseTime: defence.defenceDate.toLocaleTimeString(),
          })
          .catch((err) =>
            this.logger.error(
              `Failed to send email to ${member.email}: ${err.message}`,
            ),
          );
      }
    }

    return {
      success: true,
      message: 'Project defence scheduled successfully',
      defence: {
        id: defence.id,
        projectId: defence.projectId,
        defenceDate: defence.defenceDate?.toISOString(),
        location: defence.location,
        note: defence.note ?? null,
        scheduledBy: defence.scheduledBy ?? null,
        createdAt: defence.createdAt?.toISOString() ?? new Date().toISOString(),
      },
    };
  }

  private async logAudit(input: {
    actorUserId?: string | null;
    action: AuditActionValue;
    entityType: string;
    entityId?: string | null;
    metadata?: Record<string, any> | null;
  }) {
    try {
      await this.auditLogsService.record(input);
    } catch (error) {
      this.logger.warn(
        `Failed to record audit log for ${input.entityType}/${input.entityId ?? 'n/a'}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private ensureUploadFile(file: unknown): asserts file is {
    buffer: Buffer;
    originalname: string;
    mimetype: string;
  } {
    if (!file || typeof file !== 'object') {
      throw new BadRequestException('File is required');
    }

    for (const field of ProjectsService.requiredUploadFields) {
      if (!(field in file)) {
        throw new BadRequestException('Invalid uploaded file payload');
      }
    }
  }

  async getRelatedProjects(projectId: string, query?: string) {
    if (query && query.trim().length > 0) {
      return this.mlService.searchProjects(query);
    }

    const project = await this.repository.findProjectById(projectId);
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const metadata = {
      id: project.projectId,
      title: project.projectTitle,
      abstract: project.projectDescription || '',
      researchArea: project.researchArea || '',
    };

    return this.mlService.recommendProjects(metadata);
  }

  async downloadProjectPdf(projectId: string) {
    const project = await this.getProjectById(projectId);
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    // Build a beautiful TipTap JSON document representing the project details
    const docNode: any = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: project.projectTitle }],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Project Details' }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Research Area: ',
              marks: [{ type: 'bold' }],
            },
            { type: 'text', text: project.researchArea || 'N/A' },
          ],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Stage: ', marks: [{ type: 'bold' }] },
            { type: 'text', text: project.projectStage },
          ],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Department: ', marks: [{ type: 'bold' }] },
            { type: 'text', text: project.department || 'N/A' },
          ],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Duration: ', marks: [{ type: 'bold' }] },
            { type: 'text', text: `${project.durationMonths} Months` },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Abstract' }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text:
                project.projectDescription ||
                'No abstract description provided.',
            },
          ],
        },
      ],
    };

    // If there are members, add them
    if (project.members && project.members.length > 0) {
      docNode.content.push({
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Team Members' }],
      });

      const membersList = {
        type: 'bulletList',
        content: project.members.map((m) => ({
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: `${m.fullName} `,
                  marks: [{ type: 'bold' }],
                },
                { type: 'text', text: `(${m.role}) - ${m.email}` },
              ],
            },
          ],
        })),
      };
      docNode.content.push(membersList);
    }

    const buffer = await this.tiptapRenderer.renderToPdf(
      docNode as any,
      project.projectTitle,
    );
    const safeName =
      project.projectTitle.replace(/[^a-zA-Z0-9_\- ]/g, '').trim() || 'project';
    return { buffer, filename: `${safeName}_Proposal.pdf` };
  }
}
