import { Test, TestingModule } from '@nestjs/testing';
import { EvaluationsController } from './evaluations.controller';
import { Reflector } from '@nestjs/core';
import { AbilityFactory } from 'src/access-control/ability.factory';
import { EvaluationsService } from './evaluations.service';

describe('EvaluationsController', () => {
  let controller: EvaluationsController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [EvaluationsController],
      providers: [
        {
          provide: Reflector,
          useValue: {
            getAllAndOverride: () => undefined,
            get: () => undefined,
          },
        },
        {
          provide: AbilityFactory,
          useValue: {
            createAbility: jest.fn().mockResolvedValue({ can: () => false }),
          },
        },
        { provide: EvaluationsService, useValue: {} },
      ],
    }).compile();

    controller = module.get<EvaluationsController>(EvaluationsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
