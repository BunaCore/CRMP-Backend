import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { ConfigService } from '@nestjs/config';
import { MailProcessor } from './mail/mail.processor';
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
    MailModule,
  ],
  providers: [MailProcessor, MailProducer],
  exports: [MailProducer],
})
export class QueuesModule { }




- adrpm@crmp.edu not login.
- the change the  currency symbol to ethiopain birr currency
  - remove "New Project" button from every dashboard
    - make the profile page for each user with thier info

my:
import { Module, Logger } from '@nestjs/common';
// import { BullModule } from '@nestjs/bull';
import { ConfigService } from '@nestjs/config';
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
          addWelcomeEmailJob: async (data: any) => {
            logger.log(`[MOCK] Queued welcome email for ${data.email}`);
            return { id: 'mock-id' };
          },
          addProposalStatusEmailJob: async (data: any) => {
            logger.log(`[MOCK] Queued status email for ${data.email}`);
            return { id: 'mock-id' };
          },
          addDefenseScheduledEmailJob: async (data: any) => {
            logger.log(`[MOCK] Queued defense email for ${data.email}`);
            return { id: 'mock-id' };
          },
          addPasswordResetEmailJob: async (data: any) => {
            logger.log(`[MOCK] Queued reset email for ${data.email}`);
            return { id: 'mock-id' };
          },
          addInvitationEmailJob: async (data: any) => {
            logger.log(`[MOCK] Queued invitation email for ${data.email}`);
            return { id: 'mock-id' };
          },
        };
      },
    },
  ],
  exports: [MailProducer],
})
export class QueuesModule { }