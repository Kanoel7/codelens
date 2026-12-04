#pragma once

#include "Subsystems/GameInstanceSubsystem.h"
#include "ShopSubsystem.generated.h"

class AMarket;

UCLASS()
class UShopSubsystem : public UGameInstanceSubsystem
{
    GENERATED_BODY()

public:
    // True when the player has built a Market.
    bool HasMarket() const;

private:
    UPROPERTY()
    TObjectPtr<AMarket> Market;
};
