import { Module, Logger } from '@nestjs/common';
// import { BullModule } from '@nestjs/bull';

// import { MailProcessor } from './mail/mail.processor';
import { MailProducer } from './mail/mail.producer';
import { MailModule } from 'src/mail/mail.module';

/**
 * QueuesModule: Configures BullMQ for background jobs
 * - Redis connection for job queue
 * - Mail queue for email sending jobs
 * - MailProducer for adding jobs
 * - MailProcessor for executing jobs
 */
@Module({
  imports: [
    /*
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const url = configService.get<string>('REDIS_URL');

        return {
          redis: url,
        };
      },
    }),
    BullModule.registerQueue({
      name: 'mail',
    }),
    */
    MailModule,
  ],
  providers: [
    // MailProcessor,
    {
      provide: MailProducer,
      useFactory: () => {
        const logger = new Logger('MailProducerMock');
        return {
          addWelcomeEmailJob: (data: { email: string }) => {
            logger.log(`[MOCK] Queued welcome email for ${data.email}`);
            return Promise.resolve({ id: 'mock-id' });
          },
          addProposalStatusEmailJob: (data: { email: string }) => {
            logger.log(`[MOCK] Queued status email for ${data.email}`);
            return Promise.resolve({ id: 'mock-id' });
          },
          addDefenseScheduledEmailJob: (data: { email: string }) => {
            logger.log(`[MOCK] Queued defense email for ${data.email}`);
            return Promise.resolve({ id: 'mock-id' });
          },
          addPasswordResetEmailJob: (data: { email: string }) => {
            logger.log(`[MOCK] Queued reset email for ${data.email}`);
            return Promise.resolve({ id: 'mock-id' });
          },
          addInvitationEmailJob: (data: { email: string }) => {
            logger.log(`[MOCK] Queued invitation email for ${data.email}`);
            return Promise.resolve({ id: 'mock-id' });
          },
        };
      },
    },
  ],
  exports: [MailProducer],
})
export class QueuesModule {}
