#include "ShopSubsystem.h"

bool UShopSubsystem::HasMarket() const
{
    return Market != nullptr && IsMarketOpen();
}

bool UShopSubsystem::IsMarketOpen() const
{
    return Market->bIsOpen;
}
