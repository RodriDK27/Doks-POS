import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsNotEmpty, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';
import { BULK_MAX_ROWS } from './bulk-products.dto';

/** Lo que llegó de un producto: se suma a su existencia y, si vienen, se actualizan sus precios */
export class RestockItemDto {
  @IsString({ message: 'El ID del producto debe ser texto' })
  @IsNotEmpty({ message: 'El ID del producto es obligatorio' })
  productId: string;

  /** 0 = solo se cambian los precios */
  @IsNumber({}, { message: 'La cantidad debe ser un número' })
  @Min(0, { message: 'La cantidad no puede ser negativa' })
  quantity: number;

  @IsNumber({}, { message: 'El precio de compra debe ser un número' })
  @Min(0, { message: 'El precio de compra no puede ser negativo' })
  @IsOptional()
  purchasePrice?: number;

  @IsNumber({}, { message: 'El precio de venta debe ser un número' })
  @Min(0, { message: 'El precio de venta no puede ser negativo' })
  @IsOptional()
  sellPrice?: number;
}

export class RestockProductsDto {
  @IsArray({ message: 'Los productos deben ser una lista' })
  @ArrayMinSize(1, { message: 'Debe enviar al menos un producto' })
  @ArrayMaxSize(BULK_MAX_ROWS, { message: `Máximo ${BULK_MAX_ROWS} productos por tanda` })
  @ValidateNested({ each: true })
  @Type(() => RestockItemDto)
  items: RestockItemDto[];
}
