import { MigrationInterface, QueryRunner } from 'typeorm';

/** Precio y límites de cada plan, cambiados desde el panel del equipo. */
export class PlanSettings1798600000000 implements MigrationInterface {
  name = 'PlanSettings1798600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "plan_settings" (
      "plan" character varying(10) NOT NULL,
      "monthly_price" integer NOT NULL,
      "max_products" integer,
      "max_images_per_item" integer NOT NULL,
      "updated_by" uuid,
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "pk_plan_settings" PRIMARY KEY ("plan")
    )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "plan_settings"`);
  }
}
