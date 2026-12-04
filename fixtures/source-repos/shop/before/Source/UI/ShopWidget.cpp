#include "ShopWidget.h"
#include "TooltipWidget.h"

void UShopWidget::HandleShopOpened()
{
    UpdateButtonState();
}

void UShopWidget::UpdateButtonState()
{
    ShopButton->SetIsEnabled(true);
    TooltipWidget->SetTooltipText(TEXT("Shop available"));
}
