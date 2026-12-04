#pragma once

#include "Subsystems/GameInstanceSubsystem.h"
#include "ShopSubsystem.generated.h"

class AMarket;

UCLASS()
class UShopSubsystem : public UGameInstanceSubsystem
{
    GENERATED_BODY()

public:
    // True when the player has built a Market and it is open.
    bool HasMarket() const;
    bool IsMarketOpen() const;

private:
    UPROPERTY()
    TObjectPtr<AMarket> Market;
};
