"use client";

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import styles from "./ProductCard.module.css";
import { Product, formatPrice } from "@/app/data/data";
import { useCart } from "@/app/context/CartContext";

const formatCompactPrice = (price: number) => {
  if (price >= 1000000) {
    const val = price / 1000000;
    return val % 1 === 0 ? `${val}M` : `${val.toFixed(1)}M`;
  }
  if (price >= 100000) {
    const val = price / 1000;
    return val % 1 === 0 ? `${val}K` : `${val.toFixed(1)}K`;
  }
  return formatPrice(price);
};

const SpinnerIcon = () => (
  <svg
    width="16"
    height="16"
    fill="none"
    viewBox="0 0 24 24"
    xmlns="http://www.w3.org/2000/svg"
    style={{ animation: "spin 1s linear infinite" }}
  >
    <circle
      cx="12"
      cy="12"
      r="10"
      stroke="currentColor"
      strokeWidth="4"
      style={{ opacity: 0.25 }}
    />
    <path
      fill="currentColor"
      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
    />
    <style>{`
      @keyframes spin {
        to { transform: rotate(360deg); }
      }
    `}</style>
  </svg>
);

const CartIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="16"
    height="16"
    fill="none"
    viewBox="0 0 24 24"
    stroke="currentColor"
    strokeWidth="2.2"
  >
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M2 2h2.5l2.6 12.4a2 2 0 002 1.6h9.8a2 2 0 002-1.6l1.7-8.4H5.5"
    />
    <circle cx="9" cy="20" r="1.5" fill="currentColor" />
    <circle cx="18" cy="20" r="1.5" fill="currentColor" />
  </svg>
);

export interface ProductCardProps {
  product: Product;
  cardStyle?: React.CSSProperties;
  imageSizes?: string;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  cardStyle,
  imageSizes = "(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw",
}) => {
  const { cart, addToCart, updateQuantity } = useCart();

  const productId = product.id || (product as any)._id;

  const cartItems = cart.filter((item) => item.product.id === productId);
  const totalQtyInCart = cartItems.reduce(
    (total, item) => total + item.quantity,
    0,
  );
  const maxStock = product.stock ?? 15;

  const discountPercent = product.originalPrice
    ? Math.round(
        ((product.originalPrice - product.price) / product.originalPrice) * 100,
      )
    : 0;

  const [isAdding, setIsAdding] = useState(false);
  const [updatingAction, setUpdatingAction] = useState<
    "increase" | "decrease" | null
  >(null);

  const handleAddToCart = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsAdding(true);
    try {
      await addToCart(product, 1);
    } catch (err) {
      console.error(err);
    } finally {
      setIsAdding(false);
    }
  };

  const handleDecrease = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (cartItems.length > 0) {
      const targetItem = cartItems[0];
      setUpdatingAction("decrease");
      try {
        await updateQuantity(
          productId,
          targetItem.quantity - 1,
          targetItem.selectedColor,
          targetItem.selectedSize,
          targetItem.selectedOptions,
        );
      } catch (err) {
        console.error(err);
      } finally {
        setUpdatingAction(null);
      }
    }
  };

  const handleIncrease = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (totalQtyInCart >= maxStock) return;

    setUpdatingAction("increase");
    try {
      if (cartItems.length > 0) {
        const targetItem = cartItems[0];
        await updateQuantity(
          productId,
          targetItem.quantity + 1,
          targetItem.selectedColor,
          targetItem.selectedSize,
          targetItem.selectedOptions,
        );
      } else {
        await addToCart(product, 1);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setUpdatingAction(null);
    }
  };

  return (
    <Link
      href={`/product/${productId}`}
      className={styles.productCard}
      style={cardStyle}
    >
      <div className={styles.productImageWrapper}>
        {product.tag && <span className={styles.cardTag}>{product.tag}</span>}
        {discountPercent > 0 && (
          <span className={styles.cardDiscountTag}>-{discountPercent}%</span>
        )}
        <Image
          src={product.image}
          alt={product.title}
          fill
          className={styles.productImg}
          sizes={imageSizes}
        />
      </div>

      <div className={styles.productDetails}>
        <span className={styles.productCategory}>{product.categoryName}</span>

        <h3 className={styles.productTitle}>{product.title}</h3>

        <div className={styles.cardFooter}>
          <div className={styles.priceWrapper}>
            {product.originalPrice && (
              <span className={styles.originalPrice}>
                ₦{formatCompactPrice(product.originalPrice)}
              </span>
            )}
            <span className={styles.price}>
              ₦{formatCompactPrice(product.price)}
            </span>
          </div>

          {totalQtyInCart === 0 ? (
            /* Round Cart Icon Button when item is NOT in cart */
            <button
              type="button"
              onClick={handleAddToCart}
              disabled={isAdding}
              className={styles.addToCartBtn}
              data-no-nav-loader
              aria-label={`Add ${product.title} to cart`}
            >
              {isAdding ? <SpinnerIcon /> : <CartIcon />}
            </button>
          ) : (
            /* Dynamic Inline Counter Pill (- 1 +) when item IS in cart */
            <div
              className={styles.cardCounterPill}
              data-no-nav-loader
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
            >
              <button
                type="button"
                onClick={handleDecrease}
                disabled={updatingAction !== null}
                className={styles.cardQtyBtn}
                data-no-nav-loader
                aria-label={`Decrease ${product.title} quantity`}
              >
                {updatingAction === "decrease" ? <SpinnerIcon /> : "-"}
              </button>
              <span className={styles.cardQtyValue}>{totalQtyInCart}</span>
              <button
                type="button"
                onClick={handleIncrease}
                disabled={updatingAction !== null || totalQtyInCart >= maxStock}
                className={styles.cardQtyBtn}
                data-no-nav-loader
                aria-label={`Increase ${product.title} quantity`}
              >
                {updatingAction === "increase" ? <SpinnerIcon /> : "+"}
              </button>
            </div>
          )}
        </div>
      </div>
    </Link>
  );
};

export default ProductCard;
