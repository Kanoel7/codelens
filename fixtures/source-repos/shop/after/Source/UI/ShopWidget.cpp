#include "ShopWidget.h"
#include "TooltipWidget.h"
#include "ShopSubsystem.h"

void UShopWidget::HandleShopOpened()
{
    UpdateButtonState();
}

void UShopWidget::UpdateButtonState()
{
    const bool bHasMarket = ShopSubsystem->HasMarket();
    if (bHasMarket)
    {
        ShopButton->SetIsEnabled(true);
        TooltipWidget->SetTooltipText(TEXT("Shop available"));
    }
    else
    {
        ShopButton->SetIsEnabled(false);
        TooltipWidget->SetTooltipText(TEXT("Build a Market first"));
    }
}
